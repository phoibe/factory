#!/usr/bin/env node
// Claude Code hook: records what the agent really did (skills loaded, test runs, sub-agents) in .factory/journal/.
// Installed by scripts/sync.mjs into .claude/settings.json. It never blocks the agent: it always exits 0.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRoot, rememberRoot, sessionRoot } from './run-root.mjs';

// A Bash command runs the tests when one of its parts (heredocs left out) starts with a runner: JavaScript, Python, other languages, the project's own
// (make, just, bin/test, never the builtin « test -f ») or one part's (npm --prefix web test, make -C api test), options before the subcommand (#876).
const O = String.raw`(?:\s+[-+][\w.:=/@+-]*(?:\s+(?![-+]|test\b|check\b|verify\b)[\w./@:-]+)?)*`, E = String.raw`(?:\s|$)`;
const RUNNER = new RegExp([String.raw`(?:(?:npx|bunx|pnpm (?:exec|dlx)|yarn|bundle exec|uv run|poetry run|pipenv run)\s+)?(?:vitest|jest|playwright test|node --test|pytest|python3? -m (?:pytest|unittest)|rspec|tox|nox|ctest|(?:\.?\/)?(?:vendor\/bin\/)?(?:phpunit|pest))\b`,
  String.raw`(?:npm|pnpm|yarn|bun)${O}(?:\s+workspace\s+\S+)?(?:\s+run)?\s+test(?::[\w-]+)?${E}`, String.raw`cargo${O}\s+nextest\s+run\b|zig\s+build\s+test\b|(?:npx\s+)?(?:turbo(?:\s+run)?|nx)\s+test\b`,
  String.raw`(?:cargo|go|dotnet|mix|swift|deno|flutter|dart|sbt|lein|stack|cabal|composer|rails|(?:bundle exec\s+)?rake)${O}\s+test${E}`, String.raw`(?:\.\/)?(?:mvnw?|gradlew?)${O}\s+(?:\S*:)?(?:test|verify|check)${E}`,
  String.raw`(?:g?make|just|task)${O}\s+(?:tests?|check)(?:[-_:][\w:-]+)?${E}`, String.raw`(?:(?:ba|z)?sh\s+(?:\.?\/)?(?:[\w.-]+\/)*|(?:\.\/)?(?:[\w.-]+\/)+)(?:run[-_]?)?tests?(?:[-_][\w-]+)?(?:\.(?:sh|bash))?${E}`].map((r) => `^(?:${r})`).join('|'));
const PREFIX = /^(?:cd\s+\S+|[A-Z_][A-Z0-9_]*=\S*|timeout\s+\S+|env|time|CI=\S+)\s*/;

// The journal is committed (#820): query/env values, option values, an address's user and password and key-like strings are masked.
export const shownCommand = (cmd) => String(cmd).replace(/(?<![\w+.-])([a-z][\w+.-]*:\/\/)[^\s/@'"]+@/gi, '$1…@')
  .replace(/(^|[\s;&|(?'",#/[])([A-Za-z_][A-Za-z0-9_]*)=(?:'[^']*'|"[^"]*"|\S+)/g, '$1$2=…').replace(/(\s--?[A-Za-z][\w.-]*)(=|\s+(?!-))(?:'[^']*'|"[^"]*"|\S+)/g, '$1$2…')
  .replace(/(\s-[pPkKuU])(?=[^\s-])\S+/g, '$1…').replace(/(\s--?[A-Za-z][\w.-]*):\S+/g, '$1:…') // glued: -pSecret, --opt:secret (review #865)
  .replace(/(?<![\w+/=-])(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Za-z])[\w+/=-]{20,}/g, '…').slice(0, 200);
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

// Issue #770: taking the screenshots is the « captures » phase of a build (alive.mjs tells the board). Issue #788:
// publishing them is journaled too, the lock asks for it before the PR goes to its checks.
export function shotsEntry(cmd = '') {
  const m = withoutHeredocs(cmd).match(/(?:^|[\s;&|(])node\s+\S*shots\.mjs\s+(capture|publish)(?=[\s;&|)]|$)/);
  return m ? { kind: 'shots', step: m[1] } : null;
}

// Case matters: node --test prints « # fail 0 » on a green run.
export const FAILED_TEXT = /(\b[1-9]\d* (?:failed|failing)\b|\bFAIL\b|Tests?:\s+[1-9]\d* failed|^not ok\b|^# fail [1-9]|\bERR!|exit code [1-9]|\b(?:exit|EXIT|rc) ?[=:] ?[1-9])/m;

// The run JSON ({"repo","issue","pr","stage","models","planLimit"}) is somewhere in the first prompt of the run.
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
          if (o && typeof o.stage === 'string') return { stage: o.stage, issue: o.issue ?? null, pr: o.pr ?? null, ...(o.repo ? { repo: o.repo } : {}),
            ...(typeof o.planLimit === 'string' ? { planLimit: o.planLimit } : {}) };
        } catch { /* not JSON */ }
        break;
      }
    }
  }
  return null;
}

// A sub-agent dispatch (tool Agent, called Task by older Claude Code): which model and effort it ran on. No model
// means it inherited the session's. Roles: think and execute (issue #788), and the five of older instructions.
const ROLE_TAG = /^\s*\[\s*role\s*:\s*(think|execute|plan|code|review|audit|simple)\s*\]/i;
export function agentEntry(input) {
  if (!['Agent', 'Task'].includes(input?.tool_name)) return null;
  const i = input.tool_input || {};
  // Issue #559: the description starts with the announced role, [role:<rôle>]. The key is always written.
  const desc = String(i.description || '');
  const tag = desc.match(ROLE_TAG);
  // Issue #628: a [kind:<id>] right after the role is for the « Consommation » page, left out of the label.
  const kindTag = tag ? desc.slice(tag[0].length).match(/^\s*\[\s*kind\s*:\s*([\w-]+)\s*\]/i) : null;
  const label = String((tag ? desc.replace(tag[0], '').replace(/^\s*\[\s*kind\s*:\s*[\w-]+\s*\]/i, '') : desc) || i.subagent_type || '').replace(/\s+/g, ' ').trim().replace(/@/g, '@\u200b').slice(0, 80);
  // Issue #680: the kind is kept too (key `task`), so the lock can tell a short check from a full review round.
  return { kind: 'agent', model: i.model ? String(i.model) : null, effort: i.effort ? String(i.effort) : null, role: tag ? tag[1].toLowerCase() : null,
    ...(kindTag ? { task: kindTag[1].toLowerCase() } : {}), label };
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
    // A publish that failed published nothing (the lock must not take it for done).
    ...(shots && (shots.step !== 'publish' || !failed) ? [shots] : []),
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
  if (input.tool_name === 'Bash' && (ev === 'PostToolUse' || ev === 'PostToolUseFailure')) return entriesFor(input, now)[0] ?? null;
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
    const entries = entriesFor(input), [entry] = entries;
    const session = String(input.session_id || 'session').replace(/[^\w-]/g, '').slice(0, 36);
    if (entry) {
      const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || '.';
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
      const root = sessionRoot(session, process.env.CLAUDE_PROJECT_DIR || input.cwd || '.');
      // Loaded here, so a project whose copy lacks it still keeps its journal.
      const { heartbeat } = await import('./alive.mjs');
      heartbeat({ session, journalFile: join(root, '.factory/journal', `${session}.jsonl`) });
    }
  } catch { /* never block the agent */ }
  process.exit(0);
}
