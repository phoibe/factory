#!/usr/bin/env node
// The factory's orchestrator, run by .github/workflows/relay.yml on every project event.
//   node scripts/relay.mjs decide
//   node scripts/relay.mjs report --result success|failure --pr 12
//   node scripts/relay.mjs release            (end of an Actions agent run: PAYLOAD env)
//   node scripts/relay.mjs docs-save --bundle <file> --branch <name>   (documents of a « Préparer » run: PAYLOAD env)
//   node scripts/relay.mjs answer-save --dir <folder>                    (answer of a « Répondre » run: PAYLOAD env)
//   node scripts/relay.mjs suite-report --sha <sha> --result success|failure [--transient true] [--browsers all|chromium]
//   node scripts/relay.mjs deploy-report --result success|failure [--check <dry run outcome>]  (the deploy job's end: DEPLOY env)
import { appendFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig, parseRawConfig } from './lib/config.mjs';
import { github } from './lib/github.mjs';
import { formatUsage } from './lib/github-usage.mjs';
import { isRateLimited, isGitHubDown } from './lib/ratelimit.mjs';
import { withLock, isLostTurn, isLockTimeout } from './lib/lock.mjs';
import { toJobOutput, fromJobOutput, siteAddress } from './lib/job-output.mjs';
import { statePart } from './relay/state.mjs';
import { launchesPart } from './relay/launches.mjs';
import { deliveryPart } from './relay/delivery.mjs';
import { watchPart } from './relay/watch.mjs';
import { eventsPart } from './relay/events.mjs';
import { takeoverPart } from './relay/takeover.mjs';
import { pausePart } from './relay/pause.mjs';
import { huntPart } from './relay/hunt.mjs';
import { traversalPart } from './relay/traversal.mjs';
import { docsSavePart } from './relay/docs-save.mjs';
import { answerSavePart } from './relay/answer-save.mjs';
import { agentEndPart } from './relay/agent-end.mjs';
import { stuckPart } from './relay/stuck.mjs';
import { contractPart } from './relay/contract.mjs';
import { suitePart } from './relay/suite.mjs';
import { ROOT, rateLimitHandled, checksEndedAt, checksJobMinutes, checksWaitJobMinutes, plainField } from './relay/shared.mjs';

// The engine lives in scripts/relay/: one file per job, composed by createRelay below. Their public names stay exported here.
export { DELIVERY_MARKER, RATE_LIMIT_STEP, rateLimitHandled, linkedIssue, vercelPreview } from './relay/shared.mjs';
import { eventFromPayload, strangerMessage, ignoredEvent, withSenderTrust } from './relay/events.mjs';
import { trustedActor } from './lib/trust.mjs';
import { FACTORY_REPO } from './relay/launches.mjs';
import { watchWake } from './lib/wake-watch.mjs';
export { eventFromPayload, strangerMessage, ignoredEvent };

export function createRelay({ gh, repo, config, env = {}, fetchImpl = fetch, now = () => Date.now(), log = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const ctx = { gh, repo, config, env, fetchImpl, now, log, sleep };
  for (const part of [statePart, pausePart, launchesPart, deliveryPart, watchPart, eventsPart, takeoverPart, huntPart, traversalPart, docsSavePart, answerSavePart, agentEndPart, stuckPart, contractPart, suitePart]) Object.assign(ctx, part(ctx));
  const { handle, refilling, report, retrySoon, relaunchSoon, retryLaunches, dequeue, refill, release, fabrication, notifyWaiting, prodReport, deployFailed, releaseChecking, liveUrl, previewWait, docsSave, answerSave, suiteReport, deployReport, outputs } = ctx;
  return { handle, report: refilling(report), retrySoon, relaunchSoon, retryLaunches, dequeue, refill, release, fabrication, notifyWaiting, prodReport: refilling(prodReport), deployFailed: refilling(deployFailed), releaseChecking, liveUrl, previewWait, docsSave, answerSave, suiteReport: refilling(suiteReport), deployReport: refilling(deployReport), outputs };
}

// The smoke check's result file (smoke.mjs --out). A missing or broken file means the check could not run. Written by a
// job that runs the project's code: only its verdict and a plain detail are kept (review #813), never a PR or commit.
export function readResult(file) {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8'));
    if (['passed', 'failed', 'skipped'].includes(r.result)) return { result: r.result, ...(r.detail ? { detail: plainField(r.detail).slice(0, 500) } : {}) };
  } catch { /* below */ }
  return { result: 'skipped', detail: "la vérification n'a pas pu tourner" };
}

// The unstable checks the checks job found (its « flaky » output, a JSON list in hex): an unreadable value is none.
export function readFlaky(value) {
  try { const list = JSON.parse(fromJobOutput(value) || '[]'); return Array.isArray(list) ? list.slice(0, 5).map((x) => plainField(x).slice(0, 200)) : []; } catch { return []; }
}

// The secrets search's finds (issue #902, its « leaks » output): written by a job that runs the project's code, so
// read as fixed-form data only: at most 20 files (plain text) with a positive line number; anything else is dropped.
export function readSecrets(value) {
  let list;
  try { list = JSON.parse(fromJobOutput(value) || '[]'); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.filter((x) => x && typeof x.file === 'string' && x.file && Number.isInteger(x.line) && x.line > 0)
    .slice(0, 20).map((x) => ({ file: plainField(x.file).slice(0, 200), line: x.line }));
}

// The check a dispatch asked for (decide's preview or production output, see lib/job-output.mjs).
function readCheck() {
  try { return JSON.parse(fromJobOutput(process.env.CHECK) || '{}') || {}; } catch { return {}; }
}

// A run stopped by GitHub (its rate limit, or an outage longer than the client's retries: issue #490) is not lost: when
// its workflow step is followed by RATE_LIMIT_STEP, it ends there and the next tick re-runs it (retryRateLimited), which
// replays the very same event. Rarely, part of the work was already done and one message shows twice: better than an
// owner's « go » never seen. A run that waited too long for the queue lock is replayed the same way, and so is a run
// that lost its turn on it (issue #562): it stopped before deciding anything more. Any other error is the code's and
// fails the run.
export const retriedLater = (command, e) => (isRateLimited(e) || isGitHubDown(e) || isLockTimeout(e) || isLostTurn(e)) && rateLimitHandled(command);

export function writeOutputs(outputs) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return console.log(outputs);
  for (const [k, v] of Object.entries(outputs)) {
    const eof = `ghadelim_${randomUUID()}`; // the value is raw input: a fixed delimiter could be written in it
    appendFileSync(file, `${k}<<${eof}\n${v}\n${eof}\n`);
  }
}

let client = null; // this run's GitHub client, whose usage is printed at the end (issue #491)

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  // An empty value must never swallow the next option (« --sha --started 12 » would read « --started » as the sha).
  const arg = (name) => { const i = rest.indexOf(`--${name}`); const v = i >= 0 ? rest[i + 1] : undefined; return v?.startsWith('--') ? undefined : v; };
  const repo = process.env.GITHUB_REPOSITORY;
  const ownerLogin = process.env.GITHUB_REPOSITORY_OWNER;
  const gh = github({ token: process.env.GITHUB_TOKEN, repo });
  client = gh;
  const catalog = JSON.parse(readFileSync(join(ROOT, 'packs/catalog.json'), 'utf8'));
  const file = await gh.getContent('factory.config.json');
  const parsed = parseRawConfig(file ? Buffer.from(file.content, 'base64').toString('utf8') : null);
  const { config, warnings } = resolveConfig(parsed.raw, catalog);
  if (parsed.warning) warnings.push(parsed.warning);
  for (const w of warnings) console.log(`::warning::${w}`);
  const relay = createRelay({ gh, repo, config, env: process.env });
  if (command === 'decide') {
    const payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    // Issue #738: a read-only member of an organisation's project is an outsider in the event too.
    // Issue #817: a label gesture counts only from someone who may move a card (owner, factory bots, writers).
    const ev = await withSenderTrust(eventFromPayload(process.env.GITHUB_EVENT_NAME, await gh.writersOnly(payload)),
      (login) => trustedActor(login, ownerLogin, gh.isWriter));
    // A stranger's comment, or his own request opened, closed or reopened, decides nothing: it never waits for the lock
    // nor delays the owner's events behind it.
    if (strangerMessage(ev)) console.log("decision: ignore (message ou demande de quelqu'un d'autre que le propriétaire)");
    else if (ignoredEvent(ev)) console.log('decision: ignore (le battement de la factory vient de wake.yml)');
    // One decision at a time in the whole repository: see lib/lock.mjs.
    else {
      await withLock(gh.queueLock, () => relay.handle(ev, { ownerLogin }));
      if (repo === FACTORY_REPO) await watchWake({ gh, owner: ownerLogin }); // issue #959: after the event, whose turn on the lock comes first
    }
  } else if (command === 'report') {
    // A report may merge and then dequeue: same lock as the decisions. The checks' duration is measured up to the end
    // of the checks job (else now), never after the wait for a runner or for the lock (see report: a cancelled run is a hung test only when it reached the time limit).
    const reportAt = checksEndedAt(await gh.runJobs(process.env.GITHUB_RUN_ID).catch(() => [])) ?? Date.now();
    await withLock(gh.queueLock, () => relay.report({ now: reportAt, result: arg('result'), pr: Number(arg('pr')), runId: process.env.GITHUB_RUN_ID, sha: arg('sha'), started: Number(arg('started')) || null, queued: Number(arg('queued')) || null, transient: ['server', 'denied', 'machine'].includes(arg('transient')) ? arg('transient') : arg('transient') === 'true',
      flaky: readFlaky(arg('flaky')), timedOut: arg('timed-out') === 'true', base: arg('base') || null, conflict: arg('conflict') === 'true', secrets: readSecrets(arg('leaks')), light: arg('light') === 'true' }));
    await relay.retrySoon(Number(arg('pr'))); // first retry after an outage, outside the lock
    await relay.relaunchSoon(); // a fix whose launch failed for a passing reason: first relaunch, outside the lock
    await withLock(gh.queueLock, () => relay.notifyWaiting()); // the recette may just have started waiting for the owner
  } else if (command === 'release') {
    // The lock and the replay need no queue lock: done first, they never wait behind it. Then the place the run may
    // have freed is filled at once (issue #384), under the same lock as the decisions.
    // HEADS: the card's PRs as decide saw them; AGENT_RESULT: the results of the three agent jobs (one ran, issue #735).
    let heads = null;
    try { heads = process.env.HEADS ? JSON.parse(process.env.HEADS) : null; } catch { heads = null; }
    const agentFailed = /\b(failure|cancelled)\b/.test(process.env.AGENT_RESULT || '');
    await relay.release(JSON.parse(fromJobOutput(process.env.PAYLOAD) || '{}'), { heads, agentFailed });
    await withLock(gh.queueLock, () => relay.refill()).catch((e) => console.log(`queue check after the run: ${e.message}`));
  } else if (command === 'docs-save') {
    // Issue #735: the documents an agent at the « Préparer » level left in a local commit, bundled by its job. The issue
    // comes from the payload the factory wrote, never from the artifact; the branch is checked against it (saveKind).
    const payload = JSON.parse(fromJobOutput(process.env.PAYLOAD) || '{}') || {};
    const workDir = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'docs-save-'));
    // The token goes to git as a header in its environment, never on a command line other accounts can read.
    const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${process.env.GITHUB_TOKEN}`).toString('base64')}`;
    const gitEnv = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: header };
    const result = await relay.docsSave({ bundlePath: resolve(String(arg('bundle') || '')), branch: arg('branch'), issue: Number(payload.issue), stage: String(payload.stage || ''), origin: `https://github.com/${repo}.git`, workDir, gitEnv });
    console.log(`docs save: ${JSON.stringify(result)}`);
    return;
  } else if (command === 'answer-save') {
    // Review of #735: the answer an agent at the « Répondre » level wrote in its artifact, posted on the payload's issue.
    const payload = JSON.parse(fromJobOutput(process.env.PAYLOAD) || '{}') || {};
    const result = await relay.answerSave({ dir: resolve(String(arg('dir') || '')), issue: Number(payload.issue) });
    console.log(`answer save: ${JSON.stringify(result)}`);
    return;
  } else if (command === 'relaunch-soon') {
    // Its own job after a decision whose launch failed for a passing reason (issue #383): the first relaunch, 2 min later.
    await relay.relaunchSoon(Number(arg('ms')) || 0);
    return;
  } else if (command === 'preview-report') {
    // After the preview check (smoke.mjs): the report goes on, with the preview's result.
    const check = readCheck();
    const url = siteAddress(fromJobOutput(arg('url'))) || check.url || null;
    const res = url ? readResult(arg('result-file')) : { result: 'skipped', detail: "la preview n'est pas apparue" };
    await withLock(gh.queueLock, () => relay.report({ result: 'success', pr: Number(check.pr), sha: check.sha, preview: { ...res, url, runId: process.env.GITHUB_RUN_ID } }));
    await relay.relaunchSoon(); // a fix whose launch failed for a passing reason: first relaunch, outside the lock
    await withLock(gh.queueLock, () => relay.notifyWaiting());
  } else if (command === 'preview-url') {
    // The preview job waits for the preview here, without the queue lock: minutes that block no decision.
    const url = await relay.previewWait(readCheck());
    writeOutputs({ url: toJobOutput(url) });
    return;
  } else if (command === 'release-step') {
    // The new version of a release is online: move its card to « Vérification du site en ligne » (issue #370).
    await relay.releaseChecking(readCheck());
    return;
  } else if (command === 'live-url') {
    const check = readCheck();
    let url = await relay.liveUrl(check.sha, { since: Number(check.retriedAt) || 0, url: check.url || null });
    // The re-run of a failed publication published nothing at all: as good as a second failure.
    if (url === null && check.deployRetried) url = { failed: true, detail: "la nouvelle tentative n'a rien publié en 10 minutes" };
    writeOutputs({ url: toJobOutput(typeof url === 'string' ? url : ''), deployFailed: url?.failed ? 'true' : 'false', deployFailure: url?.failed ? toJobOutput(JSON.stringify(url)) : '' });
    return;
  } else if (command === 'prod-report') {
    const check = readCheck();
    // The re-check of a stuck « Remettre en ligne » card is gone (issue #792): one dispatched before reports nothing.
    if (check.redo) { console.log('re-check of a redo card: no longer used, nothing reported'); return; }
    if (arg('deploy-failed') === 'true') {
      let failure = {};
      try { failure = JSON.parse(fromJobOutput(process.env.DEPLOY_FAILURE) || '{}') || {}; } catch { /* no details */ }
      await withLock(gh.queueLock, () => relay.deployFailed({ pr: Number(check.pr), sha: check.sha, detail: failure.detail && plainField(failure.detail).slice(0, 500), runId: Number(failure.runId) || null, retried: Boolean(check.deployRetried), release: check.release || null }));
      return;
    }
    // Issue #370: a release reached the production job without any deployment ever observed (no site opened, no
    // failure). End it as live-but-unchecked so the request closes and the button is freed, instead of staying open.
    if (!siteAddress(fromJobOutput(arg('url'))) && check.release?.issue) {
      await withLock(gh.queueLock, () => relay.prodReport({ pr: Number(check.pr), sha: check.sha, result: 'skipped', detail: "l'hébergeur n'a pas signalé la nouvelle version", release: check.release }));
      return;
    }
    const res = readResult(arg('result-file'));
    const dir = arg('dir') || '.';
    const git = (args) => execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] }).toString();
    await withLock(gh.queueLock, () => relay.prodReport({ pr: Number(check.pr), sha: check.sha, url: siteAddress(fromJobOutput(arg('url'))), ...res, runId: process.env.GITHUB_RUN_ID, git, release: check.release || null }));
  } else if (command === 'suite-report') {
    // The end of the « Suite complète » job (issue #790): its verdict on the commit it ran on.
    await withLock(gh.queueLock, () => relay.suiteReport({ sha: arg('sha'), result: arg('result'), transient: arg('transient') === 'true', runId: process.env.GITHUB_RUN_ID, browsers: arg('browsers') || '' }));
  } else if (command === 'deploy-report') {
    // The end of the project's « Déployer » command (issue #790), which got the version of a release.
    let deploy = {};
    try { deploy = JSON.parse(fromJobOutput(process.env.DEPLOY) || '{}') || {}; } catch { /* nothing to report */ }
    await withLock(gh.queueLock, () => relay.deployReport({ release: deploy.release, version: deploy.version, sha: deploy.sha, result: arg('result'), check: arg('check'), runId: process.env.GITHUB_RUN_ID }));
  } else {
    throw new Error(`unknown command ${command}`);
  }
  writeOutputs({ checks: 'false', agent: 'false', agentLevel: '', heads: '', pr: '', payload: '', preview: '', production: '', previewSha: '', productionSha: '', releaseIssue: '', suite: '', deploy: '', ...checksOutputs(config), ...relay.outputs, ...(relay.outputs.deploy ? { deploy: toJobOutput(relay.outputs.deploy) } : {}) });
}

// What the checks job reads from the decide job: its passes' limit, its backstop, and (issue #740) whether it reserves
// the dev server for the pass (unless the project unticked it) with the backstop that adds the wait for the machine.
export function checksOutputs(config) {
  return {
    checksMinutes: String(config.checksMinutes || 30),
    checksJobMinutes: String(checksJobMinutes(config.checksMinutes)),
    checksWaitJobMinutes: String(checksWaitJobMinutes(config.checksMinutes)),
    reserveMachine: config.reserveMachine === false ? 'false' : 'true',
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().finally(() => { if (client) console.log(formatUsage(client.usage())); }).catch((e) => {
    console.error(e);
    // GitHub's « too many requests » or outage: the step `RATE_LIMIT_STEP` of relay.yml fails on this output, and the
    // next tick re-runs the run (retryRateLimited), so the event is taken up instead of lost.
    if (retriedLater(process.argv[2], e)) { writeOutputs({ checks: 'false', agent: 'false', agentLevel: '', heads: '', pr: '', payload: '', preview: '', production: '', ratelimited: 'true' }); return; }
    process.exit(1);
  });
}
