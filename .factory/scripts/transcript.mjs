// Claude Code's own record of the session (~/.claude/projects/<folder>/<session>.jsonl) read as journal entries: it
// holds every tool call and its result. Read by usage.mjs and plan-limit.mjs to find the run of a session.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FAILED_TEXT, agentEntry, bashEntries, isTestCommand, runFromPrompt, shownCommand } from './journal.mjs';

const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('\n') : '');

// Transcript lines -> journal entries ({kind: run | skill | test | agent | design}), oldest first.
export function fromTranscript(lines) {
  const out = [];
  const tests = new Map();
  const designs = new Map();
  for (const line of lines) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const t = o.timestamp || null;
    const content = o.message?.content;
    if (o.type === 'user') { // each routine prompt starts a run (tool results carry no text blocks)
      const run = runFromPrompt(text(content));
      if (run) out.push({ t, kind: 'run', ...run });
    }
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b?.type === 'tool_use' && b.name === 'Skill') {
        const name = b.input?.skill || b.input?.name || b.input?.command;
        if (name) out.push({ t, kind: 'skill', name: String(name), id: b.id });
      } else if (b?.type === 'tool_use' && agentEntry({ tool_name: b.name })) {
        out.push({ t, ...agentEntry({ tool_name: b.name, tool_input: b.input }), id: b.id });
      } else if (b?.type === 'tool_use' && b.name === 'Bash') {
        // Same entries as the hook (bashEntries): the outcome is only known from the result, below.
        const cmd = String(b.input?.command || '');
        for (const x of bashEntries(cmd, false)) {
          const e = { t, ...x, id: b.id };
          if (e.kind === 'test') { e.ok = false; tests.set(b.id, e); } else if (!isTestCommand(cmd)) designs.set(b.id, e);
          out.push(e);
        }
      } else if (b?.type === 'tool_result' && (designs.has(b.tool_use_id) || tests.has(b.tool_use_id))) {
        // A declaration alone that failed declares nothing; chained with the tests, it stays (see bashEntries).
        if (designs.has(b.tool_use_id) && b.is_error === true) out.splice(out.indexOf(designs.get(b.tool_use_id)), 1);
        if (tests.has(b.tool_use_id)) tests.get(b.tool_use_id).ok = b.is_error !== true && !FAILED_TEXT.test(text(b.content));
      }
    }
  }
  return out;
}

// The newest transcript of a run on `repo`, among the sessions of the last `maxAgeMs`.
export function findTranscript(repo, { projectsDir = join(homedir(), '.claude/projects'), now = Date.now(), maxAgeMs = 12 * 3600_000 } = {}) {
  const needle = JSON.stringify(repo).slice(1, -1);
  let best = null;
  for (const dir of (existsSync(projectsDir) ? readdirSync(projectsDir) : [])) {
    const full = join(projectsDir, dir);
    let files = [];
    try { files = readdirSync(full).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      const p = join(full, f);
      const m = statSync(p).mtimeMs;
      if (now - m > maxAgeMs || (best && best.m >= m)) continue;
      const head = readFileSync(p, 'utf8').slice(0, 200_000);
      if (head.includes(needle) && /\\?"stage\\?"/.test(head)) best = { p, m };
    }
  }
  return best?.p || null;
}
