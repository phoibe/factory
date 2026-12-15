// The « Pile des contrôles » (issue #834): the dev server's line for all projects, and the order the owner chooses
// (pure, tested in test/panel-pile.test.mjs). The panel writes that order in turn-order.json on the factory's
// factory-runners branch; agent/scripts/machine-turn.mjs reads it and serves the listed passes first.
import { TURN_STEP, turnOf } from './turn.mjs';
import { humanMinutes } from './eta.mjs';
import { columnFor } from './lib.mjs';

const MIN = 60_000;
const DEPLOY_STEP = `${TURN_STEP} (suite complète)`;

// A pass (one attempt of one run) by a hash of repository, run and attempt: the same as passKey in machine-turn.mjs.
// The branch is public: never a name in it.
export async function passKeyOf(fullName, runId, attempt) {
  const text = `${String(fullName).toLowerCase()}|${runId}|${attempt || 1}`;
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
}

// A run's turn, as the pile needs it: the board's turn, plus the run (its id and attempt) and the kind « deploy » for
// the full suite before going live (its step `Machine turn (suite complète)`).
export function pileTurn(run, jobs) {
  const turn = turnOf(run, jobs);
  if (!turn) return null;
  const deploy = (Array.isArray(jobs) ? jobs : []).some((j) => j?.status === 'in_progress' && (j.steps || []).some((s) => s?.name === DEPLOY_STEP));
  return { ...turn, kind: deploy ? 'deploy' : turn.kind, runId: run?.id ?? null, attempt: run?.run_attempt || 1 };
}

const KINDS = { pr: 'contrôles', branch: 'suite de branche', deploy: 'suite complète' };
export const kindLabel = (kind) => KINDS[kind] || KINDS.branch;

export const sinceText = (since, now) => `depuis ${humanMinutes((now - since) / MIN)}`;
export const waitingText = (since, now) => (now - since < MIN ? "à l'instant" : `attend ${sinceText(since, now)}`);

// The line's title: the PR's title, else its number; a suite says which.
export function pileTitle({ kind, branch, pr, title }) {
  if (kind === 'deploy') return 'Suite complète avant mise en ligne';
  if (kind === 'branch') return `Suite de la branche ${branch ?? ''}`.trim();
  return title || `Demande #${pr}`;
}

// { holder, waiting }: the pass that holds the machine (the latest to take it, if two are seen), then the waiting
// passes, those of `order` first in its order, the others by arrival. Two jobs of one run are one pass.
export function buildPile(entries, order) {
  const list = Array.isArray(entries) ? entries : [];
  const holding = list.filter((e) => e.state === 'holding').sort((a, b) => b.since - a.since);
  const index = new Map();
  (Array.isArray(order) ? order : []).forEach((k, i) => { if (!index.has(k)) index.set(k, i); });
  const at = (e) => (index.has(e.pass) ? index.get(e.pass) : Infinity);
  const seen = new Set(holding.map((e) => e.pass));
  const waiting = [];
  for (const e of list.filter((x) => x.state === 'waiting').sort((a, b) => a.since - b.since)) {
    if (seen.has(e.pass)) continue;
    seen.add(e.pass);
    waiting.push(e);
  }
  waiting.sort((a, b) => (at(a) - at(b)) || (a.since - b.since));
  return { holder: holding[0] || null, waiting };
}

// The whole order after moving the pass at `from` to `to` (a new list).
export function moveKey(keys, from, to) {
  const out = [...keys];
  const [k] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, k);
  return out;
}

// Issue #845: the PRs in the board's « Contrôles » column that the pile does not hold, and why: the agent fixes them,
// their project's checks run on GitHub's machines (public, or set so: they never wait), or they are not in line yet.
// `cards`: { full, project, number, title, labels, onQueue }; `entries`: the passes read from the runs.
export function offPile(cards, entries) {
  const inPile = new Set((Array.isArray(entries) ? entries : []).filter((e) => e.kind === 'pr').map((e) => `${e.full}#${e.pr}`));
  return (Array.isArray(cards) ? cards : []).filter((c) => columnFor(c.labels) === 'checks' && !inPile.has(`${c.full}#${c.number}`))
    .map((c) => ({ ...c, why: c.labels.includes('factory:fixing') ? 'fixing' : c.onQueue ? 'starting' : 'github' }))
    .sort((a, b) => a.project.localeCompare(b.project) || a.number - b.number);
}
const REASONS = { github: 'sur les machines GitHub, sans attendre', starting: 'se prépare, pas encore dans la file', fixing: "l'agent la corrige, ses contrôles repartiront ensuite" };
export const offPileReason = (why) => REASONS[why] || REASONS.starting;
