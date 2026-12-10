#!/usr/bin/env node
// Claude Code hook: records what the agent really did (skills loaded, test runs, sub-agents) in .factory/journal/.
// Installed by scripts/sync.mjs into .claude/settings.json. It never blocks the agent: it always exits 0.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRoot, rememberRoot, sessionRoot } from './run-root.mjs';

const RUNNER = /^(?:(?:npx|bunx|pnpm (?:exec|dlx)|yarn)\s+)?(?:vitest|jest|playwright test|node --test|pytest|python3? -m (?:pytest|unittest))\b|^(?:npm|pnpm|yarn|bun)(?: run)? test(?::[\w-]+)?(?:\s|$)/;
const PREFIX = /^(?:cd\s+\S+|[A-Z_][A-Z0-9_]*=\S*|timeout\s+\S+|env|time|CI=\S+)\s*/;

// A Bash command runs the tests when one of its commands starts with a test runner. The text of a heredoc
// (a file being written that merely mentions vitest) does not count.
// The journal is committed: values set before a command (a database address, a key) are never copied.
export const shownCommand = (cmd) => String(cmd).replace(/(^|[\s;&|(])([A-Za-z_][A-Za-z0-9_]*)=(?:'[^']*'|"[^"]*"|\S+)/g, '$1$2=…').slice(0, 200);

const withoutHeredocs = (cmd) => String(cmd).replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, '');

export function isTestCommand(cmd = '') {
  const code = withoutHeredocs(cmd);
  return code.split(/&&|\|\||[;|\n()]/).some((part) => {
    let p = part.trim();
    for (let prev = null; prev !== p;) { prev = p; p = p.replace(PREFIX, ''); }
    return RUNNER.test(p);
  });
}
// Issue #679: the agent declares a « petite retouche » or a « critique » design by running design-scope.mjs;
// a command that only mentions the script (cat, grep, a heredoc) declares nothing.
export function designEntry(cmd = '') {
  const m = withoutHeredocs(cmd).match(/(?:^|[\s;&|(])node\s+\S*design-scope\.mjs\s+(retouche|critique)(?=[\s;&|)]|$)/);
  return m ? { kind: 'design', scope: m[1] } : null;
}

// Issue #770: taking the screenshots is the « captures » phase of a build (alive.mjs tells the board).
export const shotsEntry = (cmd = '') => (/(?:^|[\s;&|(])node\s+\S*shots\.mjs\s+capture(?=[\s;&|)]|$)/.test(withoutHeredocs(cmd)) ? { kind: 'shots' } : null);

// Case matters: node --test prints « # fail 0 » on a green run.
export const FAILED_TEXT = /(\b[1-9]\d* (?:failed|failing)\b|\bFAIL\b|Tests?:\s+[1-9]\d* failed|^not ok\b|^# fail [1-9]|\bERR!|exit code [1-9])/m;

// The models of the roles that may do the upstream thinking (issue #550): the payload's `models`, else the defaults
// of scripts/lib/models.mjs (copied here because this script is installed alone in each project).
export const ROLE_DEFAULTS = { plan: 'fable', review: 'fable' };
const roleModels = (models) => Object.fromEntries(Object.entries(ROLE_DEFAULTS).map(([role, def]) => {
  const v = models && typeof models === 'object' ? models[role] : null;
  const m = typeof v === 'string' ? v : v?.model; // { model, effort } in the payload, or the model alone
  return [role, m ? String(m) : def];
}));

// The run JSON ({"repo","issue","pr","stage","models","economy","planLimit"}) is somewhere in the first prompt of the run.
export function runFromPrompt(prompt = '') {
  const text = String(prompt);
  // Every balanced {...} block, outermost first, until one parses as a run (it may hold nested objects).
  for (let i = text.indexOf('{'); i !== -1; i = text.indexOf('{', i + 1)) {
    let depth = 0;
    for (let j = i; j < text.length; j++) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}' && --depth === 0) {
        try {
          const o = JSON.parse(text.slice(i, j + 1));
          if (o && typeof o.stage === 'string') return { stage: o.stage, issue: o.issue ?? null, pr: o.pr ?? null, ...(o.repo ? { repo: o.repo } : {}), models: roleModels(o.models), ...(o.economy === true ? { economy: true } : {}),
            ...(typeof o.planLimit === 'string' ? { planLimit: o.planLimit } : {}) };
        } catch { /* not JSON */ }
        break;
      }
    }
  }
  return null;
}

// A sub-agent dispatch (tool Agent, called Task by older Claude Code): which model and effort it ran on, and whether
// it worked in its own copy. No model means it inherited the session's.
const ROLE_TAG = /^\s*\[\s*role\s*:\s*(plan|code|review|audit|simple)\s*(?::\s*(amont)\s*)?\]/i;
export function agentEntry(input) {
  if (!['Agent', 'Task'].includes(input?.tool_name)) return null;
  const i = input.tool_input || {};
  // Issue #559: the description starts with the announced role, [role:<rôle>] or [role:plan:amont] for the upstream
  // thinking. The key is always written: its presence tells a journal written since #559.
  const desc = String(i.description || '');
  const tag = desc.match(ROLE_TAG);
  // Issue #628: a [kind:<id>] right after the role is for the « Consommation » page, left out of the label.
  const kindTag = tag ? desc.slice(tag[0].length).match(/^\s*\[\s*kind\s*:\s*([\w-]+)\s*\]/i) : null;
  const label = String((tag ? desc.replace(tag[0], '').replace(/^\s*\[\s*kind\s*:\s*[\w-]+\s*\]/i, '') : desc) || i.subagent_type || '').replace(/\s+/g, ' ').trim().replace(/@/g, '@\u200b').slice(0, 80);
  // Issue #680: the kind is kept too (key `task`), so the lock can tell a short check from a full review round.
  const entry = { kind: 'agent', model: i.model ? String(i.model) : null, effort: i.effort ? String(i.effort) : null, role: tag ? tag[1].toLowerCase() : null,
    ...(tag?.[2] ? { up: true } : {}), ...(kindTag ? { task: kindTag[1].toLowerCase() } : {}), label };
  // Issue #417: a task of a large plan built at the same time as others works in its own copy (git worktree).
  return i.isolation === 'worktree' ? { ...entry, copy: true } : entry;
}

function responseFailed(res) {
  if (res == null) return false;
  if (typeof res === 'string') return FAILED_TEXT.test(res);
  for (const k of ['exitCode', 'exit_code', 'code', 'returnCode']) if (typeof res[k] === 'number') return res[k] !== 0;
  if (res.interrupted === true || res.is_error === true) return true;
  return FAILED_TEXT.test([res.stdout, res.stderr, res.output].filter(Boolean).join('\n'));
}

// A Bash call -> its journal entries: the design declaration and/or the test run (one command may do both).
// The exit status of a chained command cannot be told apart: when it also runs the tests, a failure is the
// tests' (the red step of TDD) and the declaration is kept; a declaration alone that failed declares nothing.
export function bashEntries(cmd, failed) {
  const design = designEntry(cmd);
  const test = isTestCommand(cmd);
  const shots = shotsEntry(cmd);
  return [
    ...(design && (test || !failed) ? [design] : []),
    ...(test ? [{ kind: 'test', cmd: shownCommand(cmd), ok: !failed }] : []),
    ...(shots ? [shots] : []),
  ];
}

// One hook input -> its journal entries (usually one, none when there is nothing worth keeping).
export function entriesFor(input, now = new Date()) {
  const t = now.toISOString();
  const ev = input.hook_event_name;
  if (input.tool_name === 'Bash' && (ev === 'PostToolUse' || ev === 'PostToolUseFailure')) {
    const failed = ev !== 'PostToolUse' || responseFailed(input.tool_response);
    return bashEntries(String(input.tool_input?.command || ''), failed).map((e) => ({ t, ...e }));
  }
  const entry = entryFor(input, now);
  return entry ? [entry] : [];
}

// One hook input -> its first journal entry, or null (entriesFor gives them all).
export function entryFor(input, now = new Date()) {
  const t = now.toISOString();
  const ev = input.hook_event_name;
  if (ev === 'UserPromptSubmit') {
    const run = runFromPrompt(input.prompt);
    return run ? { t, kind: 'run', ...run } : null;
  }
  if (input.tool_name === 'Skill' && ev === 'PostToolUse') {
    const i = input.tool_input || {};
    const name = i.skill || i.name || i.command;
    return name ? { t, kind: 'skill', name: String(name) } : null;
  }
  // A sub-agent is stamped at launch (PreToolUse): a foreground one only reaches PostToolUse when it has finished,
  // which would hide that several ran at the same time. PostToolUse stays as a fallback; the id keeps the first.
  if (ev === 'PreToolUse' || ev === 'PostToolUse') {
    const agent = agentEntry(input);
    if (agent) return { t, ...agent };
  }
  if (input.tool_name === 'Bash' && (ev === 'PostToolUse' || ev === 'PostToolUseFailure')) {
    return entriesFor(input, now)[0] ?? null;
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
    const entries = entriesFor(input);
    if (entries.length) {
      const entry = entries[0];
      const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || '.';
      const session = String(input.session_id || 'session').replace(/[^\w-]/g, '').slice(0, 36);
      let root;
      if (entry.kind === 'run') { root = findRoot(projectDir, entry.repo); rememberRoot(session, root); } else root = sessionRoot(session, projectDir);
      const dir = join(root, '.factory/journal');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${session}.jsonl`);
      // Each clone's settings carry the hook, so one call can reach it twice: keep it once.
      const id = input.tool_use_id ? String(input.tool_use_id) : null;
      let seen = '';
      try { seen = readFileSync(file, 'utf8'); } catch { /* new file */ }
      const dup = id ? seen.includes(`"id":${JSON.stringify(id)}`) : entry.kind === 'run' && seen.split('\n').some((l) => l.includes('"kind":"run"') && l.includes(`"stage":${JSON.stringify(entry.stage)}`));
      if (!dup) appendFileSync(file, entries.map((e) => JSON.stringify(id ? { ...e, id } : e) + '\n').join(''));
    }
    // The agent's sign of life on the card, so the factory does not take a long run for a dead one (alive.mjs).
    if (input.hook_event_name !== 'UserPromptSubmit') {
      const session = String(input.session_id || 'session').replace(/[^\w-]/g, '').slice(0, 36);
      const root = sessionRoot(session, process.env.CLAUDE_PROJECT_DIR || input.cwd || '.');
      // Loaded here, so a project whose copy lacks it still keeps its journal.
      const { heartbeat } = await import('./alive.mjs');
      heartbeat({ session, journalFile: join(root, '.factory/journal', `${session}.jsonl`) });
    }
  } catch { /* never block the agent */ }
  process.exit(0);
}
