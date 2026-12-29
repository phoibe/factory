#!/usr/bin/env node
// Claude Code hook: the lock, the only step guard (issue #788). A build, bugfix, foundation, audit or ui-polish run
// cannot open its PR (nor hand it to the next step with factory:checks / factory:visual-review) while its journal
// lacks a step or its changelog entry, nor hand it to the checks before its changed screens' captures are published,
// and it is sent back once when it tries to stop early. Installed by scripts/sync.mjs. After MAX_DENIALS refusals in
// one run it lets the agent through (the PR's « Fabrication » alert remains), so a run can never be stuck.
// When it lets the agent stop, it takes off the run's lock if the card is at rest (release.mjs, issue #674).
// It also refuses, in every factory run and without limit, reading the messages of a thread other than through
// thread.mjs (issue #565), and leaves the witness that it runs in this session, without which thread.mjs reads nothing (issue #733).
// It refuses a `git push` whose update with the base branch was imitated or lost base changes (merge-guard.mjs,
// issue #731), up to MERGE_GUARD_MAX times per run, on a count of its own.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baseRef, branchFiles, problems } from './journal-check.mjs';
import { entries, guardDecision, mergeFindings, pushes } from './merge-guard.mjs';
import { sessionRoot, witnessGate } from './run-root.mjs';
import { brokenShotRows } from './shots.mjs';

export const MAX_DENIALS = 3;
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g;

// A command continued with a backslash is one line for the shell: join it before matching.
const commandOf = (input) => String(input?.command || '').replace(HEREDOC, '').replace(/\\\r?\n/g, ' ');

// A gh api / curl call that sends fields (gh api then POSTs unless told otherwise), and one that says GET.
// `-Fbody=@c.md` (no space) too; curl's `-fsSL` is not a field.
const SENDS_FIELDS = /\s-[fF](?:\s|[\w[\]]+=)|\s-d[\s@]|\s--(field|raw-field|input|data[\w-]*)\b/;
const EXPLICIT_GET = /(-X\s*|--method[\s=]+|--request[\s=]+)[Gg][Ee][Tt]\b|^curl\b.*(?:\s-[a-zA-Z]*G[a-zA-Z]*(?=\s|$)|\s--get\b)/;
// Each gh api / curl call on its own, so a read chained to a write (or the other way round) does not hide it.
const apiCalls = (cmd) => cmd.split('\n').flatMap((l) => l.split(/(?=\b(?:gh\s+api|curl)\b)/));
// A call's own arguments: up to the first shell operator outside quotes (| ; & ) or a backtick, a `$(…)` of the
// call itself excepted), so what a pipe or a chained command adds (`grep -F`, `cut -f`, `echo -f`) is not taken for
// the call's fields.
export function ownArgs(call) {
  let quote = null;
  let depth = 0;
  for (let i = 0; i < call.length; i++) {
    const ch = call[i];
    if (quote === "'") { if (ch === quote) quote = null; continue; }
    if (ch === '$' && call[i + 1] === '(') { depth++; i++; continue; }
    if (ch === ')' && depth) { depth--; continue; }
    if (quote) { if (ch === quote) quote = null; } else if (ch === '"' || ch === "'") quote = ch;
    else if ('|;&)`'.includes(ch)) return call.slice(0, i);
  }
  return call;
}

// Does this tool call open a PR? A read of the pull requests does not: -X GET with -f filters, or a query string
// (`/pulls?head=…`, often inside $(…) to find the PR number) that a POST opening a PR never carries.
export function opensPr(tool, input = {}) {
  if (/create_pull_request$/.test(tool || '')) return true;
  if (tool !== 'Bash') return false;
  const cmd = commandOf(input);
  if (/\bgh\s+pr\s+create\b/.test(cmd)) return true;
  const posts = new RegExp(`(${SENDS_FIELDS.source}|-X\\s*POST|--method[\\s=]+POST|--request[\\s=]+POST)`);
  return apiCalls(cmd).some((c) => /^(gh\s+api|curl)\b.*\/pulls(?=$|[\s'"])/.test(c) && posts.test(c) && !EXPLICIT_GET.test(c));
}

// Issue #565: the messages of an issue or PR (review remarks included) are read only through thread.mjs, which leaves
// aside the messages of people outside the project. Reading one comment by its id stays allowed (thread.mjs never
// gives the id of a message left aside), and so do the issue or PR themselves (labels, state, branch).
export const THREAD_REFUSAL = "Verrou de la factory : les messages d'une demande ou d'une PR (remarques de relecture comprises) ne se lisent que par "
  + '`node .factory/scripts/thread.mjs <numéro> [--repo owner/name]`, qui laisse de côté les messages des personnes extérieures au projet. '
  + 'Si ce script échoue, ne lis pas le fil autrement : arrête-toi.';
// The address ends there (a trailing slash allowed): not `…/comments/123`, `…/comments/$ID`, `…/comments/"$ID"`,
// `…/comments/<id>`, `…/comments.patch` nor `…/replies`.
// One path segment, a $(…) in it included. The alternatives never match the same text (a `$` starts a $(…) or stands
// alone), so a failed match does not try every way of splitting many $(…): no exponential time.
const SEGMENT = String.raw`(?:\$\([^)]*\)|\$(?!\()|[^/\s'"?$])+`;
const THREAD_ADDRESS = new RegExp(String.raw`\/(issues|pulls|commits|\$[\w{}]+|\{[^}\s]*\})\/(?:comments|${SEGMENT}\/(?:comments|timeline|ccr\/review_threads(?:\/\d+)?|\{[^}\s]*(?:comments|timeline|reviews)[^}\s]*\}|reviews(?:\/${SEGMENT}\/comments)?))(?:\/(?!["']?[\w%.$<{(-])|(?![\w/%.-]))`, 'i');
const WRITES = new RegExp(`(${SENDS_FIELDS.source}|(-X\\s*|--method[\\s=]+|--request[\\s=]+)(POST|PATCH|PUT|DELETE)\\b)`, 'i');
// The address as GitHub reads it (review #865): no quotes nor backslashes, %XX decoded, no `//`, `/./` nor `x/../`.
function plainAddress(c) {
  let u = c.replace(/["'\\]/g, '').replace(/%([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));
  for (let prev = null; prev !== u;) { prev = u; u = u.replace(/(?<!:)\/{2,}/g, '/').replace(/\/\.(?=\/)/g, '').replace(/\/(?!\.\.\/)[^/\s]+\/\.\.(?=\/)/g, ''); }
  return u;
}
// A call that reads: no field sent, or a method said GET (quotes are the shell's: `-X 'GET'` is a GET, review #865).
const reads = (c) => { const u = c.replace(/["']/g, ''); return !WRITES.test(u) || EXPLICIT_GET.test(u); };
// curl -f is --fail, not a field.
const withoutCurlFail = (c) => (/^curl\b/.test(c) ? c.replace(/\s-f(?=\s)/g, ' ') : c);
// A curl call that names its host, and not GitHub (a local server, another site): not a thread read. A host given by a
// variable may be GitHub's, so it is judged like GitHub.
const curlElsewhere = (c) => /^curl\b/.test(c) && /\bhttps?:\/\/[^/\s'"]/i.test(c) && !/github\.com/i.test(c);
// Each `gh issue …` / `gh pr …` call on its own arguments.
const ghCalls = (cmd) => cmd.split('\n').flatMap((l) => l.split(/(?=\bgh\s+(?:issue|pr)\b)/)).map(ownArgs);
// The PR activity subscription brings every message of the PR, outsiders' included, raw into the session (review #865).
const MCP_THREAD_TOOLS = /(get_issue_comments|get_pull_request_comments|get_pull_request_reviews|get_pull_request_review_comments|subscribe_pr_activity)$/;
// Security pass #732: the web page of an issue or PR shows every message, and so does the API's address of its thread.
const WEB_THREAD = /^(?:https?:\/\/)?(?:www\.)?github\.com\/[^/\s]+\/[^/\s]+\/(?:issues|pull)\/\d+(?:[/?#]|$)/i;
const API_HOST = /^(?:https?:\/\/)?api\.github\.com\//i;
function fetchesThread(url) {
  const u = String(url || '').trim();
  return WEB_THREAD.test(u) || (API_HOST.test(u) && THREAD_ADDRESS.test(u));
}
// Security pass #813: the other ways around the lock. A GraphQL query that is not a mutation but hides its text (in a
// here-document or a file); another program that fetches a thread's address or an issue's web page; a gh api call whose
// address is a variable. A link written in a here-document (a PR's text) is not a fetch: those bodies are left out.
const NODE_EVAL = String.raw`node\s+(?:-[\w-]*(?:=\S+)?\s+)*?(?:-e|--eval|-p|--print)|deno\s+eval|bun\s+(?:-e|--eval)`;
const FETCHERS = new RegExp(String.raw`(?:^|[\s;&|(])(?:wget|curl|python3?|perl|ruby|lynx|w3m|aria2c|${NODE_EVAL})\b|(?:^|[\s;&|(])https?(?=\s)`);
// A GraphQL read of the messages: any field whose name ends in comments, reviews or timelineItems (latestReviews too), or a
// query whose text is not written in the command (a file, --input, a variable or a $(…)), review #865.
const GRAPHQL_THREAD = /(?:comments|reviews|reviewthreads|timelineitems)(?:[\s,]|#[^\n]*\n)*[({]/i;
const GRAPHQL_HIDDEN = /--input\b|query=@|query=["']?\$/;
// The first argument of a gh api call that is not an option nor an option's value: its address.
const GH_VALUED = /^(?:-[HXfFqtp]|--(?:header|method|field|raw-field|jq|template|hostname|cache|preview|input))$/;
function ghAddress(call) {
  const words = call.replace(/^gh\s+api\s*/, '').match(/"[^"]*"|'[^']*'|\S+/g) || [];
  for (let i = 0; i < words.length; i++) {
    if (GH_VALUED.test(words[i])) { i++; continue; }
    if (!words[i].startsWith('-')) return words[i];
  }
  return '';
}
// An interpreter or a shell fed by a here-document runs its text: that text is judged as a command of its own.
const FED_INTERPRETER = /(?:^|[\s;&|(])(?:python3?|perl|ruby|node|deno|bun|bash|sh|zsh)\b[^\n<|;&"'$()]*<<-?\s*(['"]?)\w+\1/;
const bodiesOf = (raw) => [...raw.matchAll(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)\n\s*\2\s*(?=\n|$)/g)].map((m) => m[3]);
const WEB_THREAD_ANYWHERE = /\bgithub\.com\/[^/\s'"]+\/[^/\s'"]+\/(?:issues|pull)\/\d+(?![\d])/i;
function otherWays(raw, cmd, calls) {
  if (/\bgh\s+api\s+graphql\b/.test(raw) && !/\bmutation\b/.test(raw) && (GRAPHQL_THREAD.test(raw) || GRAPHQL_HIDDEN.test(raw))) return true;
  if (FED_INTERPRETER.test(raw) && bodiesOf(raw).some((b) => readsThread('Bash', { command: b })
    || (/api\.github\.com/i.test(b) && THREAD_ADDRESS.test(b.replace(/["']/g, ''))))) return true;
  // The program and the address are looked for outside quoted texts (a link in a commit message or a PR's text is no
  // fetch; a quoted address alone stays), except in an interpreter's script, whose text is quoted.
  const bare = cmd.replace(/"[^"]*\s[^"]*"|'[^']*\s[^']*'/g, '""');
  const where = new RegExp(String.raw`(?:^|[\s;&|(])(?:python3?|perl|ruby|${NODE_EVAL})\b`).test(bare) ? cmd : bare;
  if (FETCHERS.test(bare) && ((/api\.github\.com/i.test(where) && THREAD_ADDRESS.test(where.replace(/["']/g, ''))) || WEB_THREAD_ANYWHERE.test(where.replace(/api\.github\.com/gi, '')))) return true;
  return calls.some((c) => /^gh\s+api\b/.test(c) && (/^["']?[$`{]/.test(ghAddress(c)) || (!ghAddress(c).includes('/') && /\bxargs\b/.test(cmd))) && reads(c));
}

export function readsThread(tool, input = {}) {
  const name = tool || '';
  if (name === 'WebFetch') return fetchesThread(input?.url);
  if (MCP_THREAD_TOOLS.test(name)) return true;
  if (/issue_read$/.test(name)) return input?.method === 'get_comments';
  if (/pull_request_read$/.test(name)) return ['get_comments', 'get_review_comments', 'get_reviews'].includes(input?.method);
  if (name !== 'Bash') return false;
  const cmd = commandOf(input);
  const viewsThread = /^gh\s+(issue|pr)\s+(?:(?:-R\s*|--repo[\s=]+)\S+\s+)*(view|list|status)\b.*?(\s--comments\b|\s-c\b|--json[\s=]+['"]?[\w,]*\b(comments|reviews|latestReviews)\b)/s;
  if (ghCalls(cmd).some((c) => viewsThread.test(c))) return true;
  const calls = apiCalls(cmd).map((c) => withoutCurlFail(ownArgs(c)));
  if (calls.some((c) => /^gh\s+api\s+graphql\b/.test(c) && GRAPHQL_THREAD.test(c) && !/\bmutation\b/.test(c))) return true;
  if (otherWays(String(input?.command || ''), cmd, calls)) return true;
  // Quotes inside the address (`repos/"$REPO"/issues/'5'/comments`) are the shell's: the address is read without them.
  return calls.some((c) => /^(gh\s+api|curl)\b/.test(c) && !curlElsewhere(c) && THREAD_ADDRESS.test(plainAddress(c)) && reads(c));
}

// Does this tool call open a PR, or hand it to the next step?
export function handsOver(tool, input = {}) {
  if (opensPr(tool, input)) return true;
  if (/(add|update)_(issue_)?labels?$|issue_write$/.test(tool || '')) return /factory:(checks|visual-review)/.test(JSON.stringify(input));
  if (tool !== 'Bash') return false;
  const cmd = commandOf(input);
  if (/\bgh\s+pr\s+edit\b[^\n]*--add-label[^\n]*factory:(checks|visual-review)/.test(cmd)) return true;
  return /(gh\s+api|curl)\b[^\n]*\blabels\b[^\n]*factory:(checks|visual-review)/.test(cmd);
}

// The texts a tool call may post as a message: the command itself (heredocs included), the files it sends with
// body=@file, --input file or $(cat file), and the body of a GitHub MCP call.
export function postedTexts(tool, input = {}, { readFile = () => null, cwd = '.' } = {}) {
  if (tool !== 'Bash') return /^mcp__github__/.test(tool || '') ? [input.body, input.comment].filter((x) => typeof x === 'string') : [];
  const cmd = String(input.command || '');
  if (!/\b(gh\s+(api|pr|issue)|curl)\b/.test(cmd)) return [];
  const paths = [...cmd.matchAll(/=@(['"]?)([^\s'"]+)\1|--input\s+(['"]?)([^\s'"]+)\3|\$\((?:cat\s+|<\s*)(['"]?)([^\s'")]+)\5\s*\)/g)]
    .map((m) => m[2] || m[4] || m[6]).filter((f) => f && f !== '-');
  // curl -d @file, --data-binary @file, gh pr create --body-file file
  for (const m of cmd.matchAll(/(?:\s-d|--data[\w-]*|--body-file)[\s=]+@?(['"]?)([^\s'"]+)\1/g)) if (m[2] !== '-') paths.push(m[2].replace(/^@/, ''));
  return [cmd, ...paths.map((f) => readFile(isAbsolute(f) ? f : join(cwd, f))).filter((x) => typeof x === 'string')];
}

// Issue #375: a screenshots message whose table is not the tool's own (a row that would show a broken link).
export function shotsRefusal(tool, input, io) {
  const broken = [...new Set(postedTexts(tool, input, io).flatMap(brokenShotRows))];
  if (!broken.length) return null;
  return ["Verrou de la factory : ce message de captures ne s'afficherait pas, ces lignes du tableau ne sont pas des images :",
    ...broken.map((l) => `- ${l}`),
    'Ne publie pas le tableau des captures : la factory le publie elle-même à partir des images poussées (issue #378). '
    + 'Retire le tableau de ton message (garde tes phrases), puis republie.'].join('\n');
}

// The hook's answer for one input, or null to let it through. `env` gives the files and the stages (each a value, or a
// function that reads it only when needed: the thread refusal must depend neither on git nor on the config), the
// journal and config.
export function decide(input, { files: givenFiles, read, stages: givenStages, sessionText, readFile, cwd, root, mergeGuard }) {
  let fileList;
  let stageMap;
  const files = () => (fileList ??= typeof givenFiles === 'function' ? givenFiles() : givenFiles);
  const stages = () => (stageMap ??= typeof givenStages === 'function' ? givenStages() : givenStages);
  const ev = input.hook_event_name;
  const runEntry = entries(sessionText).filter((e) => e.kind === 'run').at(-1);
  if (!runEntry) return null; // not a factory run
  // Never gives way, and spends none of the MAX_DENIALS: reading around the sorting is never needed.
  if (ev === 'PreToolUse' && readsThread(input.tool_name, input.tool_input)) {
    return { thread: true, out: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: THREAD_REFUSAL } } };
  }
  // Issue #731: its own count, so it neither reads nor spends the MAX_DENIALS. A broken guard lets the push through.
  if (ev === 'PreToolUse' && input.tool_name === 'Bash' && mergeGuard && pushes(commandOf(input.tool_input), input.cwd || cwd, root || cwd || input.cwd)) {
    let guarded = null;
    try { guarded = guardDecision(sessionText, mergeGuard); } catch { /* never break a run */ }
    if (guarded) {
      return { guard: guarded.guard, out: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: guarded.reason } } };
    }
  }
  const denials = entries(sessionText).filter((e) => e.kind === 'gate').length;
  if (denials >= MAX_DENIALS) return null;
  const missing = (handing = null) => problems(files(), read, stages(), { stage: runEntry.stage, current: sessionText, handing });
  if (ev === 'PreToolUse') {
    const shots = shotsRefusal(input.tool_name, input.tool_input, { readFile, cwd: input.cwd || cwd });
    if (shots) return { gate: true, out: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: shots } } };
    if (!handsOver(input.tool_name, input.tool_input)) return null;
    const list = missing(opensPr(input.tool_name, input.tool_input) ? 'pr' : 'checks');
    if (!list.length) return null;
    // Everything at once: each refusal spends one of the run's MAX_DENIALS.
    const reason = ['Verrou de la factory : la PR ne peut pas avancer, ces étapes manquent dans le journal :', ...list.map((l) => `- ${l}`),
      'Fais-les (avec l\'outil Skill pour un skill), commit, puis réessaie.'].join('\n');
    return { gate: true, out: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } } };
  }
  if (ev === 'Stop') {
    if (input.stop_hook_active) return null;
    // Issue #633: a run stopped by the plan limit ends at once; the steps it could not do are its next run's.
    if (entries(sessionText).some((e) => e.kind === 'plan-limit')) return null;
    if (!files().some((f) => !f.startsWith('.factory/journal/'))) return null; // nothing built yet (a question, a block)
    const list = missing();
    if (!list.length) return null;
    const reason = ['Verrou de la factory : avant de t\'arrêter, ces étapes manquent dans le journal :', ...list.map((l) => `- ${l}`),
      "Fais-les, puis termine le run comme prévu. Si tu t'arrêtes exprès (question au propriétaire, blocage expliqué sur l'issue), arrête-toi simplement."].join('\n');
    return { gate: true, out: { decision: 'block', reason } };
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let stopsHere = null; // the journal of a run the hook lets stop
  try {
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
    const session = String(input.session_id || 'session').replace(/[^\w-]/g, '').slice(0, 36);
    // Issue #733: first, the witness that the lock runs in this session (thread.mjs reads nothing without it).
    try { if (input.session_id) witnessGate(session); } catch { /* best effort */ }
    const root = sessionRoot(session, process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
    const sessionPath = join(root, '.factory/journal', `${session}.jsonl`);
    if (existsSync(sessionPath)) {
      if (input.hook_event_name === 'Stop') stopsHere = sessionPath;
      const read = (f) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return null; } };
      const cfg = join(root, '.factory/config.resolved.json');
      const stages = () => (existsSync(cfg) ? JSON.parse(readFileSync(cfg, 'utf8')).stages || {} : {});
      const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
      const readFile = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
      const quietGit = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
      const mergeGuard = () => mergeFindings(quietGit, baseRef(quietGit));
      const res = decide(input, { files: () => branchFiles(git), read, stages, sessionText: read(`.factory/journal/${session}.jsonl`), readFile, cwd: input.cwd || root, root, mergeGuard });
      const id = input.tool_use_id ? String(input.tool_use_id) : null;
      const counted = id && read(`.factory/journal/${session}.jsonl`).includes(`"id":${JSON.stringify(id)}`);
      if (res) {
        // Each clone's settings carry the hook: the same refusal reached twice counts once. A thread refusal is not
        // journaled: it never counts toward MAX_DENIALS.
        // A merge guard refusal has its own entry (issue #731).
        const entry = res.guard
          ? { t: new Date().toISOString(), kind: 'merge-guard', ...(id ? { id } : {}), ...res.guard }
          : { t: new Date().toISOString(), kind: 'gate', event: input.hook_event_name, ...(id ? { id } : {}) };
        if (!counted && !res.thread) appendFileSync(sessionPath, JSON.stringify(entry) + '\n');
        process.stdout.write(JSON.stringify(res.out));
        if (res.out?.decision === 'block') stopsHere = null; // sent back to work: its lock stays
      }
    }
  } catch { /* never break the agent: on any error, let it through */ }
  // Issue #674: the run ends here, its lock goes with it when the card is at rest (release.mjs), whatever the agent
  // remembered. Loaded here, so a project whose copy lacks it still has its lock.
  if (stopsHere) {
    try { (await import('./release.mjs')).releaseAtStop(stopsHere); } catch { /* the relay frees it */ }
  }
  process.exit(0);
}
