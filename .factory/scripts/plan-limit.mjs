#!/usr/bin/env node
// Limite du forfait atteinte (issue #633). Claude refuses a model because the owner's plan is full: the run stops at
// once, its card is set aside, and the whole factory pauses until the announced end time.
//
// This module holds the pure rules: recognising the refusal (Claude's wording is not a contract, so several known
// shapes are matched), reading its end time, the factory-wide pause kept in the hub file (`pause.json` on branch
// `claude/factory-pause` of phoibe/factory), and the hidden note written on the card's « Dernier lancement » comment.
// Below them, the agent side: stopForPlanLimit and the command line, run with `node` like every factory script.
//
//   node .factory/scripts/plan-limit.mjs --model <famille> --text-file <fichier>   (the pilot, a sub-agent refused)
//   node .factory/scripts/plan-limit.mjs [--hook]      (StopFailure hook, matcher rate_limit: the pilot refused)
//   node .factory/scripts/plan-limit.mjs --end <since> (a run resumed from that pause ends it)
//
// Every failure is silent: the hook and --end always exit 0, --model exits 1 only to say it is not the plan limit.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SESSION_MARKER } from './alive.mjs';
import { sessionRoot } from './run-root.mjs';
import { argsJson, repoFromRemote, trusted, writerCheck, writersOnly } from './specs.mjs';
import { findTranscript, fromTranscript } from './transcript.mjs';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
export const UNKNOWN_PAUSE_MS = 86_400_000;

const FAMILIES = new Set(['fable', 'opus', 'sonnet', 'haiku']);
const SHAPES = [
  /\b(?:hit|reached) your (?:(5-hour|weekly|session|daily|fable|opus|sonnet|haiku)\s+)?(?:usage\s+)?limit\b/i,
  /\busage limit reached\b/i,
  /\b(5-hour|weekly|fable|opus|sonnet|haiku) limit reached\b/i,
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const EPOCH = /\|(\d{10})\b/;
const RELATIVE = /\bresets in (\d+)\s*(h|hours?|min|minutes?)\b/i;
const ISO = /\bresets\s+(?:at\s+)?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)/i;
const CLOCK = /\bresets\s+(?:at\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(?:(\d{4}),\s*)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([^)]+)\))?/i;

// The zone, or UTC when absent or unknown to this Node.
function zoneOf(name) {
  const zone = String(name || '').trim();
  if (!zone) return 'UTC';
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return zone; } catch { return 'UTC'; }
}

// The wall clock of `t` in `zone`, as {y, mo (0-based), d, h, mi}.
function wallOf(t, zone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(t));
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get('year'), mo: get('month') - 1, d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

// The zone's offset at `t`, in ms (wall clock read as UTC, minus `t`).
function offsetAt(t, zone) {
  const w = wallOf(t, zone);
  return Date.UTC(w.y, w.mo, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000;
}

// A wall time in a zone, as epoch ms: guess with Date.UTC, subtract the offset, correct once.
function epochOf(y, mo, d, h, mi, zone) {
  const guess = Date.UTC(y, mo, d, h, mi);
  const first = guess - offsetAt(guess, zone);
  return guess - offsetAt(first, zone);
}

function clockUntil(m, now) {
  const [, mon, day, year, hour, minute, ampm, zoneName] = m;
  const zone = zoneOf(zoneName);
  let h = Number(hour) % 12;
  if (ampm.toLowerCase() === 'pm') h += 12;
  const mi = Number(minute || 0);
  if (h > 23 || mi > 59) return null;
  if (mon) {
    const mo = MONTHS.indexOf(mon.toLowerCase());
    if (mo < 0) return null;
    if (year) return epochOf(Number(year), mo, Number(day), h, mi, zone);
    const y = wallOf(now, zone).y;
    for (const candidate of [y - 1, y, y + 1]) {
      const t = epochOf(candidate, mo, Number(day), h, mi, zone);
      if (t >= now - DAY) return t;
    }
    return null;
  }
  const today = wallOf(now, zone);
  const t = epochOf(today.y, today.mo, today.d, h, mi, zone);
  return t >= now - MIN ? t : epochOf(today.y, today.mo, today.d + 1, h, mi, zone);
}

// The announced end of a refusal, in epoch ms, or null.
function untilOf(text, now) {
  let m = EPOCH.exec(text);
  if (m) return Number(m[1]) * 1000;
  m = RELATIVE.exec(text);
  if (m) return now + Number(m[1]) * (m[2].toLowerCase().startsWith('h') ? 60 * MIN : MIN);
  m = ISO.exec(text);
  if (m) {
    const t = Date.parse(m[1]);
    if (Number.isFinite(t)) return t;
  }
  m = CLOCK.exec(text);
  if (m) {
    const t = clockUntil(m, now);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

// A plan limit read from Claude's refusal text, or null when the text is something else.
export function planLimitOf(text, now) {
  const s = String(text ?? '');
  for (const shape of SHAPES) {
    const m = shape.exec(s);
    if (!m) continue;
    const word = (m[1] || '').toLowerCase();
    const family = FAMILIES.has(word) ? word : null;
    return { scope: family ? 'model' : 'all', family, until: untilOf(s, now) };
  }
  return null;
}

// The StopFailure hook's input: Claude Code says `rate_limit`, the refused model is the pilot's own.
export function fromHook(input, now) {
  if (input?.error !== 'rate_limit') return null;
  const limit = planLimitOf(`${input.error_details ?? ''} ${input.last_assistant_message ?? ''}`, now)
    || { scope: 'all', family: null, until: null };
  return limit.scope === 'model' ? { ...limit, scope: 'pilot' } : limit;
}

// Whether a pause still holds: until its end, or UNKNOWN_PAUSE_MS after it started when the end is unknown.
export function pauseActive(p, now) {
  if (!p || p.endedAt) return false;
  return p.until != null ? now < p.until : now - Date.parse(p.since) < UNKNOWN_PAUSE_MS;
}

// The hub lives on a public branch of the factory (issue #732): it never names a project, a private one included.
// It keeps a key of the project's name instead, as the dev server's status file does (scripts/runners.mjs).
export const projectKey = (repo) => createHash('sha256').update(`factory-pause:${String(repo || '').toLowerCase()}`).digest('hex').slice(0, 16);

// The hub's first card as one project sees it: its own card named, another project's card by its key only. A hub
// written before #732 named the project in clear: read the same way.
export function firstCardFor(first, repo) {
  if (!first) return null;
  const key = first.key ?? (first.repo ? projectKey(first.repo) : null);
  return key === projectKey(repo) ? { repo, issue: first.issue } : { key, issue: first.issue };
}

// Records a refusal in the hub. The first card of a pause is the one that rings the owner.
export function claimPause(hub, limit, card, now) {
  if (pauseActive(hub, now)) {
    const later = hub.until != null && limit?.until != null && limit.until > hub.until;
    return { hub: later ? { ...hub, until: limit.until } : hub, changed: later, first: false, firstCard: firstCardFor(hub.first, card.repo) };
  }
  const first = { key: projectKey(card.repo), issue: card.issue };
  const fresh = {
    v: 1, since: new Date(now).toISOString(), until: limit?.until ?? null,
    scope: limit?.scope ?? 'all', family: limit?.family ?? null, first,
  };
  return { hub: fresh, changed: true, first: true, firstCard: { repo: card.repo, issue: card.issue } };
}

// Ends the pause that started at `since` (a later pause is left alone).
export function endPause(hub, since, now) {
  if (!hub || hub.since !== since || hub.endedAt) return { hub, changed: false };
  return { hub: { ...hub, endedAt: new Date(now).toISOString() }, changed: true };
}

// The hidden note on the card's « Dernier lancement » comment.
export const PLAN_LIMIT_NOTE = '<!-- factory-plan-limit';
const NOTE = /\n*<!-- factory-plan-limit (\{.*?\}) -->/s;

// The comment with its plan-limit note set (one note, replaced in place). `<` and `>` are escaped as in
// writeRelaunch, so the JSON never ends the hidden comment.
export function markPlanLimit(body, note) {
  const text = String(body || '');
  const json = JSON.stringify(note).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const line = `\n${PLAN_LIMIT_NOTE} ${json} -->`;
  return NOTE.test(text) ? text.replace(NOTE, () => line) : `${text}${line}`;
}

export function readPlanLimitNote(body) {
  const m = NOTE.exec(String(body || ''));
  if (!m) return null;
  try {
    const note = JSON.parse(m[1]);
    return note && typeof note === 'object' ? note : null;
  } catch { return null; }
}

// ——— The agent side: stopping the run (I/O) ———

export const HUB_BRANCH = 'claude/factory-pause';
const HUB_FILE = 'pause.json';
const TRIES = 3;
export const NOT_PLAN_LIMIT = "Ce n'est pas la limite du forfait : continue comme d'habitude.";
export const STOPPED = "Limite du forfait atteinte : run arrêté. Termine le run maintenant, sans rien publier d'autre.";
export const ENDED = 'Pause terminée.';

// The agent's own GitHub access (REST only, see AGENT.md). stderr is kept: it holds the HTTP status.
const defaultGh = (args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
const defaultGit = (cwd) => (args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const statusOf = (e) => Number(/HTTP (\d{3})/.exec(`${e?.message ?? ''} ${e?.stderr ?? ''}`)?.[1]) || null;

// The hub as it is now: { hub, sha } (both null when the file does not exist yet), or null when it cannot be read.
function readHub(gh, factoryRepo) {
  try {
    const file = JSON.parse(gh(['api', `repos/${factoryRepo}/contents/${HUB_FILE}?ref=${HUB_BRANCH}`]));
    return { hub: JSON.parse(Buffer.from(String(file.content || ''), 'base64').toString('utf8')), sha: file.sha };
  } catch (e) {
    return statusOf(e) === 404 ? { hub: null, sha: null } : null;
  }
}

// The hub branch, created from main's head on its first use.
function ensureBranch(gh, factoryRepo) {
  try { gh(['api', `repos/${factoryRepo}/git/ref/heads/${HUB_BRANCH}`]); return; } catch (e) { if (statusOf(e) !== 404) throw e; }
  const main = JSON.parse(gh(['api', `repos/${factoryRepo}/git/ref/heads/main`]));
  gh(['api', '-X', 'POST', `repos/${factoryRepo}/git/refs`, '-f', `ref=refs/heads/${HUB_BRANCH}`, '-f', `sha=${main.object.sha}`]);
}

// Reads the hub, applies `change` and writes it when it changed; a write that lost a race (409/422) reads again.
// Returns { written, read, result }: `read` is the last hub read (null when unreadable), `result` what change returned.
function updateHub(gh, factoryRepo, change, message) {
  let read = null;
  let result = null;
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const current = readHub(gh, factoryRepo);
    if (!current) return { written: false, read, result };
    read = current.hub;
    result = change(current.hub);
    if (!result.changed) return { written: true, read, result };
    try {
      if (!current.sha) ensureBranch(gh, factoryRepo);
      const content = Buffer.from(`${JSON.stringify(result.hub, null, 2)}\n`).toString('base64');
      gh(['api', '-X', 'PUT', `repos/${factoryRepo}/contents/${HUB_FILE}`, '-f', `message=${message}`, '-f', `content=${content}`,
        '-f', `branch=${HUB_BRANCH}`, ...(current.sha ? ['-f', `sha=${current.sha}`] : [])]);
      return { written: true, read, result };
    } catch (e) {
      if (![409, 422].includes(statusOf(e))) return { written: false, read, result };
    }
  }
  return { written: false, read, result };
}

export function endHubPause({ since, gh = defaultGh, now = Date.now(), factoryRepo = 'phoibe/factory' }) {
  return updateHub(gh, factoryRepo, (hub) => endPause(hub, since, now), 'chore: plan-limit pause ended').written;
}

// The work of the run, kept on its branch: committed when dirty, pushed when ahead (or never pushed).
export function saveWork(git) {
  try {
    if (!git(['rev-parse', '--abbrev-ref', 'HEAD']).startsWith('claude/')) return false;
    git(['add', '-A']);
    if (git(['status', '--porcelain'])) git(['commit', '--quiet', '--no-verify', '-m', 'wip: limite du forfait atteinte']);
    let ahead = true;
    try { ahead = Number(git(['rev-list', '--count', '@{u}..HEAD'])) > 0; } catch { /* no upstream yet */ }
    if (ahead) git(['push', '--quiet', '--no-verify', '-u', 'origin', 'HEAD']);
    return true;
  } catch { return false; }
}

// Writes the note on the trusted « Dernier lancement » comment of `n`, or posts one carrying it. A read-only member of an
// organisation's project is an outsider (issue #738): his comment is never edited.
export function noteCard(gh, repo, n, note) {
  const owner = String(repo).split('/')[0];
  try {
    const comments = JSON.parse(gh(['api', `repos/${repo}/issues/${n}/comments?per_page=100`]) || '[]'); // one page: the relay posts this comment at the card's first launch, so it is among the first 100
    const mine = writersOnly(comments, owner, writerCheck(argsJson(gh), repo)).find((c) => String(c.body || '').includes(SESSION_MARKER) && trusted(c, owner));
    if (mine) gh(['api', '-X', 'PATCH', `repos/${repo}/issues/comments/${mine.id}`, '-f', `body=${markPlanLimit(mine.body, note)}`]);
    else gh(['api', '-X', 'POST', `repos/${repo}/issues/${n}/comments`, '-f', `body=${markPlanLimit(`${SESSION_MARKER}\n<!-- factory-agent -->`, note)}`]);
  } catch { /* silent: the relay still sees the lock go and the stale-lock path remains */ }
}

// Stops the run on a plan limit, each step best-effort (see the issue #633 plan, task 3).
export function stopForPlanLimit({ limit, run, root = process.cwd(), gh = defaultGh, git = defaultGit(root), now = Date.now(),
  factoryRepo = 'phoibe/factory', journalFile = null }) {
  if (!run || run.stage === 'question') return null;
  const card = { repo: run.repo, issue: run.issue ?? run.pr };
  // (1) This run resumed that pause: a new refusal is a new limit.
  if (run.planLimit) endHubPause({ since: run.planLimit, gh, now, factoryRepo });
  // (2) The factory-wide pause.
  const claim = updateHub(gh, factoryRepo, (hub) => claimPause(hub, limit, card, now), 'chore: plan-limit pause');
  let res;
  if (claim.written && claim.result) res = { first: claim.result.first, firstCard: claim.result.firstCard, hubSince: claim.result.hub.since };
  else {
    const active = pauseActive(claim.read, now);
    res = { first: !active, firstCard: active ? firstCardFor(claim.read.first, card.repo) : { repo: card.repo, issue: card.issue }, hubSince: null };
  }
  // (3) The work done so far.
  saveWork(git);
  // (4) The note the relay turns into a set-aside card, (5) the lock removed.
  const note = { at: new Date(now).toISOString(), stage: run.stage, issue: run.issue ?? null, pr: run.pr ?? null, scope: limit?.scope ?? 'all',
    family: limit?.family ?? null, until: limit?.until ?? null, first: res.first, firstCard: res.firstCard, hubSince: res.hubSince };
  const cards = [run.issue, run.pr].filter(Boolean);
  for (const n of cards) noteCard(gh, run.repo, n, note);
  for (const n of cards) {
    try { gh(['api', '-X', 'DELETE', `repos/${run.repo}/issues/${n}/labels/factory:running`]); } catch { /* 404: already gone */ }
  }
  // (6) The journal: the Stop gate lets this run end.
  if (journalFile) {
    try {
      mkdirSync(dirname(journalFile), { recursive: true });
      appendFileSync(journalFile, `${JSON.stringify({ t: new Date(now).toISOString(), kind: 'plan-limit' })}\n`);
    } catch { /* silent */ }
  }
  return res;
}

const firstRun = (lines) => {
  for (const line of lines) {
    try { const e = JSON.parse(line); if (e?.kind === 'run' && e.repo && (e.issue || e.pr)) return e; } catch { /* not a line */ }
  }
  return null;
};
const familyOf = (model) => String(model || '').toLowerCase().match(/fable|opus|sonnet|haiku/)?.[0] ?? null;
const sessionId = (s) => String(s || 'session').replace(/[^\w-]/g, '').slice(0, 36);
const option = (argv, name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

// The command line. Returns the exit code; prints with `log`; never throws.
export function main(argv, { stdin, gh = defaultGh, git, cwd = process.cwd(), env = process.env, now = Date.now(), projectsDir,
  log = (l) => console.log(l) } = {}) {
  // The installed hook runs the script with no argument (run-root.mjs hookCommand): that is the hook too.
  if (argv.includes('--hook') || !argv.length) {
    try {
      const input = JSON.parse(stdin ?? readFileSync(0, 'utf8'));
      const limit = fromHook(input, now);
      if (!limit) return 0;
      const session = sessionId(input.session_id);
      const root = sessionRoot(session, env.CLAUDE_PROJECT_DIR || input.cwd || cwd);
      const journalFile = join(root, '.factory/journal', `${session}.jsonl`);
      const run = firstRun(readFileSync(journalFile, 'utf8').split('\n'));
      stopForPlanLimit({ limit, run, root, gh, git: git ?? defaultGit(root), now, journalFile });
    } catch { /* silent: the hook never fails */ }
    return 0;
  }
  if (argv.includes('--end')) {
    try { endHubPause({ since: option(argv, '--end'), gh, now }); } catch { /* silent */ }
    log(ENDED);
    return 0;
  }
  let limit = null;
  try { limit = planLimitOf(readFileSync(option(argv, '--text-file'), 'utf8'), now); } catch { /* unreadable: not recognised */ }
  if (!limit) { log(NOT_PLAN_LIMIT); return 1; }
  if (limit.scope === 'model' && !limit.family) limit = { ...limit, family: familyOf(option(argv, '--model')) };
  try {
    const gitRun = git ?? defaultGit(cwd);
    const repo = repoFromRemote(gitRun(['config', '--get', 'remote.origin.url']));
    const transcript = findTranscript(repo, projectsDir ? { projectsDir } : {});
    const run = transcript ? fromTranscript(readFileSync(transcript, 'utf8').split('\n')).find((e) => e.kind === 'run') : null;
    if (run && !run.repo) run.repo = repo;
    if (run?.stage === 'question') return 0;
    const journalFile = transcript ? join(cwd, '.factory/journal', `${sessionId(basename(transcript, '.jsonl'))}.jsonl`) : null;
    stopForPlanLimit({ limit, run, root: cwd, gh, git: gitRun, now, journalFile });
  } catch { /* silent: the pilot still ends its run */ }
  log(STOPPED);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
