// Where the run's repository is. A routine that serves several projects starts in a parent folder that
// holds one clone per repository, so $CLAUDE_PROJECT_DIR is not the project: the run JSON names the repo,
// and the hooks remember the answer for the rest of the session in a small file outside the repositories.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const isProject = (d) => existsSync(join(d, '.factory')) || existsSync(join(d, '.git'));

export function findRoot(projectDir, repo) {
  const name = String(repo || '').split('/').pop();
  if (!name || basename(projectDir) === name) return projectDir;
  const sub = join(projectDir, name);
  if (existsSync(sub) && isProject(sub)) return sub;
  return projectDir;
}

export const sessionId = (raw) => String(raw || '').replace(/[^\w-]/g, '').slice(0, 36) || 'session';
const pointer = (session) => join(tmpdir(), 'factory-runs', `${sessionId(session)}.json`);

export function rememberRoot(session, root) {
  try { mkdirSync(join(tmpdir(), 'factory-runs'), { recursive: true }); writeFileSync(pointer(session), JSON.stringify({ root })); } catch { /* best effort */ }
}

// The run's repository for a hook call: the remembered one, else the project folder itself.
export function sessionRoot(session, projectDir) {
  try { return JSON.parse(readFileSync(pointer(session), 'utf8')).root || projectDir; } catch { return projectDir; }
}

// Shell command for .claude/settings.json: runs the factory script of the project folder, or of the first
// clone inside it (the multi-project layout). It never fails the hook when no script is there.
export function hookCommand(script) {
  const rel = `.factory/scripts/${script}`;
  return `for d in "$CLAUDE_PROJECT_DIR" "$CLAUDE_PROJECT_DIR"/*; do if [ -f "$d/${rel}" ]; then exec node "$d/${rel}"; fi; done; exit 0`;
}


// Issue #733: the gate hook leaves a witness of its session each time it runs, so thread.mjs can tell whether the lock
// is loaded in this session (it is not when a routine serving several projects starts in their parent folder).
const witness = (session) => join(tmpdir(), 'factory-runs', `${sessionId(session)}.gate`);
const WITNESS_MAX_AGE = 10 * 60_000;
// Without the session id (another Claude Code version), only a witness left in the last minute counts: the gate runs
// right before the very Bash call that starts thread.mjs.
const ANY_WITNESS_MAX_AGE = 60_000;

export function witnessGate(session, now = Date.now()) {
  try { mkdirSync(join(tmpdir(), 'factory-runs'), { recursive: true }); writeFileSync(witness(session), String(now)); } catch { /* best effort */ }
}

const fresh = (file, now, maxAge) => {
  try { const age = now - Number(readFileSync(file, 'utf8')); return age >= 0 && age <= maxAge; } catch { return false; }
};

export function gateWitnessed(session, now = Date.now()) {
  if (String(session || '').trim()) return fresh(witness(session), now, WITNESS_MAX_AGE);
  const dir = join(tmpdir(), 'factory-runs');
  let names = [];
  try { names = readdirSync(dir).filter((f) => f.endsWith('.gate')); } catch { return false; }
  return names.some((f) => fresh(join(dir, f), now, ANY_WITNESS_MAX_AGE));
}
