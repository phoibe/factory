// Issue #735 (ADR 0054): at the « Préparer » level the agent holds no right to write in the project. It leaves its
// documents in a local commit; the factory's own job (relay.yml, docs-save) judges what the branch changes and saves it.
// This file is the judgement, with no IO: which branch may be saved, and which of its changed paths are refused.
import { isDocFile } from '../relay/shared.mjs';

// The two branch shapes the factory saves for an issue (agent/stages/docs.md and stack.md), nothing else.
export function saveKind(branch, issue) {
  if (!Number.isInteger(issue) || issue <= 0) return null;
  if (branch === `claude/docs-${issue}`) return 'docs';
  if (branch === `claude/issue-${issue}-stack`) return 'stack';
  return null;
}

// The stack sheet and the run journal the agent adds to each of its commits (agent/AGENT.md, « Journal de fabrication »):
// the stack PR's « Fabrication » comment reads it.
export const isStackDocFile = (f) => f === 'STACK.md' || /^\.factory\/journal\/[^/]+\.jsonl$/.test(f);

export const allowedFor = (kind) => (kind === 'docs' ? isDocFile : kind === 'stack' ? isStackDocFile : () => false);

// `rawDiff`: the output of `git diff --raw --no-renames -z <base> <tip>`. A path is refused unless it is added or
// changed as a plain file (mode 100644: no symlink, no submodule, no executable), named without control characters, and allowed for this kind of save.
// Output that cannot be read is refused as a whole.
export function saveProblems(rawDiff, kind) {
  const allowed = allowedFor(kind);
  const parts = String(rawDiff || '').split('\0');
  if (parts.at(-1) === '') parts.pop();
  const refused = [];
  for (let i = 0; i < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(parts[i]);
    const path = parts[i + 1];
    if (!m || path === undefined) return [...refused, '(modification illisible)'];
    const [, , mode, status] = m;
    // A control character (a newline) in a name is never one the factory writes: refused, whatever the rest says.
    if (!['A', 'M'].includes(status) || mode !== '100644' || /[\u0000-\u001f\u007f]/.test(path) || !allowed(path)) refused.push(path);
  }
  return refused;
}
