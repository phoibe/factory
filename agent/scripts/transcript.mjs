// Fallback journal, read from Claude Code's own record of the session. A routine that serves several
// projects starts in their parent folder, where Claude Code does not load the projects' hooks: nothing is
// journaled live. The transcript (~/.claude/projects/<folder>/<session>.jsonl) still holds every tool call
// and its result, written by Claude Code itself, so the journal is rebuilt from it.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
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

// Claude Code writes each sub-agent's tool calls to <session>/subagents/agent-*.jsonl, not to the session file. Their
// entries (never a run: a sub-agent's prompt may quote the routine's) are merged with the session's in time order.
function withSubagents(p, main) {
  const dir = join(dirname(p), basename(p, '.jsonl'), 'subagents');
  let files = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return main; }
  const subs = files.flatMap((f) => {
    try { return fromTranscript(readFileSync(join(dir, f), 'utf8').split('\n')).filter((e) => e.kind !== 'run'); } catch { return []; }
  });
  return [...main, ...subs].map((e, i) => ({ e, i }))
    .sort((a, b) => String(a.e.t ?? '').localeCompare(String(b.e.t ?? '')) || a.i - b.i).map((x) => x.e);
}

// Writes .factory/journal/<session>.jsonl from the transcript when the hooks wrote nothing for this run. A journal
// already written from the transcript is rebuilt (the session went on since), keeping the entries other scripts
// added to it (journal-check's « upstream » entries), each after the transcript entries older than it. A kept entry
// whose kind and `id` the transcript already gives is not written twice.
export function importTranscript(root, repo, opts = {}) {
  const p = findTranscript(repo, opts);
  if (!p) return null;
  const session = basename(p, '.jsonl').replace(/[^\w-]/g, '').slice(0, 36);
  const file = join(root, '.factory/journal', `${session}.jsonl`);
  const existing = existsSync(file) ? readFileSync(file, 'utf8').split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
  if (existing.some((e) => e.kind === 'run' && e.source !== 'transcript')) return file; // the hooks did it
  const entries = withSubagents(p, fromTranscript(readFileSync(p, 'utf8').split('\n'))).map((e) => ({ ...e, source: 'transcript' }));
  if (!entries.some((e) => e.kind === 'run')) return null;
  const key = (e) => `${e.kind} ${e.id}`;
  const ids = new Set(entries.filter((e) => e.id != null).map(key));
  for (const e of existing.filter((x) => x.source !== 'transcript' && !(x.id != null && ids.has(key(x))))) {
    const next = e.t == null ? -1 : entries.findIndex((x) => x.source === 'transcript' && String(x.t) > String(e.t));
    if (next === -1) entries.push(e);
    else entries.splice(next, 0, e);
  }
  mkdirSync(join(root, '.factory/journal'), { recursive: true });
  writeFileSync(file, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return file;
}
