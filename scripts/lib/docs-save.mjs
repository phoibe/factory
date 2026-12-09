// Issue #735 (ADR 0054): at the « Préparer » level the agent holds no right to write in the project. It leaves its
// documents in a local commit; the factory's own job (relay.yml, docs-save) judges what the branch changes and saves it.
// This file is the judgement, with no IO but the first bytes of a bundle (isBundleFile): which branch may be saved,
// and which of its changed paths are refused.
import { lstatSync, openSync, readSync, closeSync } from 'node:fs';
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
// changed (a stack save's journal: added only) as a plain file (mode 100644: no symlink, no submodule, no executable), named without control characters, and allowed for this kind of save.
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
    // A run's journal is a new file of that run: another run's journal is never changed.
    const journal = kind === 'stack' && path !== 'STACK.md';
    if (!['A', 'M'].includes(status) || (journal && status !== 'A') || mode !== '100644' || /[\u0000-\u001f\u007f]/.test(path) || !allowed(path)) refused.push(path);
  }
  return refused;
}

// The prototype variants of the questions (agent/stages/grilling.md, step 3 bis): at the « Préparer » level the agent
// commits them on the local assets branch (shots.mjs publish --local). Only images added under the issue's folder, at
// the paths shots.mjs writes (pr-<issue>/<run>/compare/<screen>.<image>), are pushed; no SVG (it can carry a script).
const IMAGE_PATH = /^pr-(\d+)\/[A-Za-z0-9._-]+\/compare\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:png|jpe?g|webp|gif)$/;
export function assetProblems(rawDiff, issue) {
  const parts = String(rawDiff || '').split('\0');
  if (parts.at(-1) === '') parts.pop();
  const refused = [];
  for (let i = 0; i < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(parts[i]);
    const path = parts[i + 1];
    if (!m || path === undefined) return [...refused, '(modification illisible)'];
    const [, , mode, status] = m;
    const at = IMAGE_PATH.exec(path);
    if (status !== 'A' || mode !== '100644' || !at || Number(at[1]) !== issue || path.split('/').some((x) => x === '..' || x === '.')) refused.push(path);
  }
  return refused;
}

// The first bytes of the image kinds a save accepts: a file named as an image must be one.
export function isImageBytes(buf) {
  const b = Buffer.from(buf || []);
  const starts = (hex, at = 0) => b.subarray(at, at + hex.length / 2).equals(Buffer.from(hex, 'hex'));
  return starts('89504e470d0a1a0a') || starts('ffd8ff') || starts('474946383761') || starts('474946383961')
    || (starts('52494646') && starts('57454250', 8));
}

// What the agent's job left in the artifact is the agent's: a « bundle » may be a symlink, a folder, or a gitfile
// (`gitdir: <path>`) that would make git enter a repository shipped next to it. Only a plain file that starts as a git
// bundle does (review of #735); git then verifies it inside the factory's own bare repository.
export function isBundleFile(path) {
  try {
    if (!lstatSync(path).isFile()) return false;
    const fd = openSync(path, 'r');
    try {
      const head = Buffer.alloc(16);
      const n = readSync(fd, head, 0, head.length, 0);
      const text = head.subarray(0, n).toString('latin1');
      return text.startsWith('# v2 git bundle\n') || text.startsWith('# v3 git bundle\n');
    } finally { closeSync(fd); }
  } catch { return false; }
}
