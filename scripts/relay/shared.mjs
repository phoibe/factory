// Constants and small helpers shared by the parts of the relay engine (scripts/relay.mjs).
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { L, AGENT_MARKER, UPDATE_BRANCH_MARKER, PROD_BUG_MARKER } from '../lib/labels.mjs';
import { isGitHubDown, isRateLimited, MAX_PAUSE_MS } from '../lib/ratelimit.mjs';
import { syncFingerprint } from '../lib/fingerprint.mjs';
import { labelSetByTrusted, trustedActor } from '../lib/trust.mjs';

// The shots table written by `shots.mjs publish` links images on this branch: its presence proves captures were shown.
export const SHOTS_BRANCH = 'claude/factory-assets';

// A step past its point of no return (the agent started, the PR merged) must not end its run on an error the tick
// replays (scripts/relay.mjs retriedLater): the replay would start a second agent on a half-moved card, and a lost
// report is never replayed after its merge (issue #732). Its writes are tried again in place when GitHub fails in
// passing, then given up with a line in the log. GitHub's rate limit too (review #813): it ended the run on the
// replayed step, and the replay started a second agent; its wait is spent here, up to a minute each time.
export const IN_PLACE_RETRIES_MS = [5_000, 30_000];
export async function inPlace({ sleep, log }, what, write) {
  for (let i = 0; ; i++) {
    try { return await write(); } catch (e) {
      if (!isGitHubDown(e) && !isRateLimited(e)) throw e;
      if (i >= IN_PLACE_RETRIES_MS.length) return log(`${what}: not done (${e.message})`);
      await sleep(isRateLimited(e) ? Math.min(Math.max(e.waitMs || 0, IN_PLACE_RETRIES_MS[i]), MAX_PAUSE_MS) : IN_PLACE_RETRIES_MS[i]);
    }
  }
}

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// The factory's files never change while it runs: their fingerprint is read from disk once per process.
let factoryFingerprint = null;
export const ownFingerprint = () => (factoryFingerprint ||= syncFingerprint(ROOT));
// The fingerprint the project's last sync wrote (.factory/synced.json); null when unreadable or missing.
export async function projectFingerprint(gh) {
  const file = await gh.getContent('.factory/synced.json').catch(() => null);
  try { return file?.content ? JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')).fingerprint ?? null : null; } catch { return null; }
}
// The checks job's own timeout-minutes in relay.yml: each of its two passes (the checks, then the one re-run of the red
// ones) has the project's « checksMinutes » (30 by default) as its step limit, and the job is a backstop over both,
// never past the 360 minutes GitHub allows a job on its own machines (above, the job would be killed there anyway).
export const CHECKS_JOB_MAX_MINUTES = 360;
export const checksJobMinutes = (minutes) => Math.min(2 * (Number(minutes) || 30) + 10, CHECKS_JOB_MAX_MINUTES);
// Just under that backstop: a cancelled run that lasted this long hit it (a hung step) and was not replaced by a newer
// run. A pass stopped by its own step limit is reported by the checks job itself (output « timedout »).
export const checksTimeoutMs = (minutes) => (checksJobMinutes(minutes) - 2) * 60_000;
// Issue #740: on the dev server a checks pass first waits for the machine (one pass at a time for all projects, in
// arrival order, issue #792). It never gives up: waiting is not a failure. Only this backstop of the job stops a wait
// that never ends (a pass killed while waiting reports `transient=machine`, and the relay starts it again
// MACHINE_RETRY_MS later, never red).
export const MACHINE_LINE_MINUTES = 1440;
export const MACHINE_RETRY_MS = 2 * 60_000;
// The checks job's step that waits for the dev server, named `Machine turn (PR #<n>)` in relay.yml (the same constant
// as TURN_STEP in panel/turn.mjs, which reads it too): it carries the job's PR, also for a run dispatched on main.
export const TURN_STEP = 'Machine turn';
export const turnStepName = (pr) => `${TURN_STEP} (PR #${pr})`;
// The checks job's backstop when it may wait for the machine: the wait comes on top of its passes. Only used on the dev
// server, where GitHub's 360-minute cap on its own machines does not apply.
export const checksWaitJobMinutes = (minutes) => checksJobMinutes(minutes) + MACHINE_LINE_MINUTES + 10;
// When the run's checks job ended (ms), from GitHub's list of the run's jobs; null when unknown. Called from a reusable
// workflow, its name carries the caller's prefix (« relay / checks »).
export function checksEndedAt(jobs) {
  const job = (jobs || []).find((j) => j?.name === 'checks' || String(j?.name || '').endsWith(' / checks'));
  const at = Date.parse(job?.completed_at || '');
  return Number.isFinite(at) ? at : null;
}
export const LOCK_MINUTES = 150; // longer than the agent's 120-minute job timeout
// A routine session has no time limit (yolivesound #115): past LOCK_MINUTES, the lock holds while the agent's sign of
// life (agent/scripts/alive.mjs, renewed every 10 min while it works) is under ALIVE_MINUTES old, up to LOCK_MAX_MINUTES.
export const ALIVE_MINUTES = 30;
export const LOCK_MAX_MINUTES = 360;
// Issue #658: an agent that published its message for the owner (a round of questions, a spec, a blocking question)
// and has not moved for this long (no comment, no sign of life) is gone, even if it forgot to take off its lock.
// The sign of life beats at most every 10 minutes and only after a tool, so the gap can exceed 10 minutes: two and a
// half beats, so that an agent still at work is never taken for gone.
export const HANDOVER_MINUTES = 25;
export const PROJECT_WORKFLOW = 'factory.yml';
// The branch the host publishes on projects whose production waits for the owner (issue #294).
export const PROD_BRANCH = 'production';
// The card that completes an older stack sheet with its « Mise en production » section (opened once per project).
export const DELIVERY_MARKER = '<!-- factory-stack-delivery -->';

export const MAX_BRANCH_UPDATES = 2;
// A branch update is marked with the commit it started from. Only the tries on the PR's current code count: a PR
// updated successfully twice (two other features merged meanwhile) is not given up on at its third conflict.
export const updateMark = (sha) => `<!-- factory-update-sha:${sha || ''} -->`;
export const branchUpdates = (comments, sha) => (comments || [])
  .filter((c) => (c.body || '').includes(UPDATE_BRANCH_MARKER) && Boolean(sha) && (c.body || '').includes(updateMark(sha))).length;
// Name of the step relay.yml fails when GitHub's rate limit stopped the relay: the next tick re-runs that run.
export const RATE_LIMIT_STEP = 'Rate limited: retried at the next tick';
export const MAX_RATE_LIMIT_ATTEMPTS = 3;
// The commands whose step in relay.yml is followed by RATE_LIMIT_STEP: only they may end quietly on the limit.
// A text the project controls (a workflow's name, a branch, a file name) written into a card of the factory: one
// line, no hidden note, no mention, no code span (#783, #790).
export const plainField = (value) => String(value ?? '').replace(/\s+/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/`/g, "'").replace(/@/g, '').trim();
export const rateLimitHandled = (command) => ['decide', 'release', 'report', 'preview-report', 'docs-save', 'answer-save', 'suite-report', 'deploy-report'].includes(command);
export { OUTAGE_RETRY_MS } from '../lib/outage.mjs';
// Saved at the end of a request's description when the agent closes it by itself: the step to resume and its PRs.
export const REOPEN_MARKER = '<!-- factory-reopen';
// Issue #817: whether the last one who added `label` on card `n` may move it (the owner, the factory's bots, or someone who
// can write); GitHub down throws, so the step stops and is replayed.
export async function labelTrusted(gh, repo, n, label) {
  return labelSetByTrusted(await gh.listEvents(n), label, (login) => trustedActor(login, String(repo || '').split('/')[0], gh.isWriter));
}

export const REOPEN_LABELS = [L.grilling, L.specReview, L.queued, L.building, L.resumeQueued, L.autoGo];
// A PR comes back only at the steps where it waits for the owner; at any other step the end of the agent's run
// restarts its checks.
export const REOPEN_PR_LABELS = [L.visualReview, L.acceptance];
export const stripReopen = (body) => String(body || '').replace(/\n*<!-- factory-reopen \{.*?\} -->\s*$/s, '');
// GitHub's own close reason for each of the agent's reasons.
export const CLOSE_STATE = { [L.alreadyDone]: 'completed', [L.duplicate]: 'duplicate', [L.obsolete]: 'not_planned' };
// In an undo PR's body: the issue that redoes the delivery, started once the undo is merged.
export const REVERT_REDO = '<!-- factory-revert-redo #';
// On a « Remettre en ligne » card: the delivery it redoes (issue #227). Older cards only say it in their text.
export const REDO_OF = '<!-- factory-redo-of #';
export function redoOf(body) {
  const text = String(body || '');
  if (!text.includes(PROD_BUG_MARKER)) return null;
  const m = /<!-- factory-redo-of #(\d+) ([0-9a-f]{7,40}) -->/.exec(text);
  if (m) return { pr: Number(m[1]), sha: m[2] };
  const pr = Number(/la PR #(\d+)/.exec(text)?.[1]);
  const sha = /cherry-pick ([0-9a-f]{7,40})/.exec(text)?.[1] || null;
  return pr ? { pr, sha } : null;
}
// The deployments that are the live site (not a PR preview): one rule with the panel.
export { isLiveEnv } from '../../panel/production.mjs';
// The issue a factory branch was made for (claude/issue-<n>-…), even when its PR forgot « Closes #n ».
export const branchIssue = (pr) => Number(/^claude\/issue-(\d+)-/.exec(pr?.head?.ref || '')?.[1]) || null;
// The issue a PR delivers: its « Closes #n », else the one its branch was made for.
export const prIssue = (pr) => linkedIssue(pr?.body) || branchIssue(pr);
export const FOOTER = '\n\n---\n_Message automatique de la software factory_';
export const say = (text) => `${AGENT_MARKER}\n${text}${FOOTER}`;
export const names = (labels = []) => labels.map((l) => (typeof l === 'string' ? l : l.name));

export function linkedIssue(body) {
  const m = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i.exec(body || '');
  return m ? Number(m[1]) : null;
}

// The preview link of the latest Vercel bot comment, once its deployment is "Ready".
export function vercelPreview(comments) {
  const body = [...comments].reverse().find((c) => c.user?.login === 'vercel[bot]')?.body || '';
  if (!/Ready\]\(|\/ready\.svg/i.test(body)) return null;
  return /\[Preview\]\((https:\/\/[^)\s]+)\)/.exec(body)?.[1] || null;
}
// Files a documentation PR may carry: the glossary and the decision records, nothing else (defined in lib/mix.mjs).
export { isDocFile } from '../lib/mix.mjs';
// A change's title without its leading tags (« [WIP] ») and technical prefix (« feat: », « fix(menu) : ») nor a trailing « (#12) » (issue #440).
export const plainTitle = (title) => String(title || 'Modification').replace(/^\s*(?:\[[^\]]*\]\s*)*/, '').replace(/^(?:(?:feat|fix)\s*(?:\([^)]*\))?\s*!?\s*:|(?:feat|fix|chore|docs|refactor|test|perf|style|build|ci|revert)(?:\([^)]*\))?!?:)\s*/i, '').replace(/\s*\(#\d+\)\s*$/, '').trim() || 'Modification';
// The first line of a release message: what left, with its version number when it has one (issue #440).
export const sentLine = (n, version) => `${version ? `Version ${version} envoyée` : 'Envoyé'} : ${n === 1 ? 'cette modification part' : `ces ${n} modifications partent`} en ligne.`;
export const CHECK_IT_YOURSELF = 'Pour vous en assurer, ouvrez-le dans quelques minutes : vous devriez y voir ces changements.';
// Text safe inside a Markdown link's [text]: its brackets, backslashes, backticks and angle brackets are escaped.
export const linkText = (text) => String(text).replace(/[\\[\]`<>]/g, (c) => `\\${c}`);

// What a log may say of a failure: its HTTP status, never the path (it names the repository and the workflows).
export function errorCode(e) {
  return /\b[1-5]\d\d\b/.exec(String(e?.message || e))?.[0] || 'error';
}
