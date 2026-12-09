// The machine turn of a checks pass (issue #740), read from the jobs of a run (pure, tested in test/panel-turn.test.mjs).
// The relay names the step `Machine turn (PR #n)` right before the first pass; a project's branch suite names its own
// step `Machine turn`. Step in progress = the pass waits for the machine; step done = the pass holds it.
import { humanMinutes } from './eta.mjs';

export const TURN_STEP = 'Machine turn';
const MIN = 60_000;
const time = (iso) => {
  const t = Date.parse(iso ?? '');
  return Number.isFinite(t) ? t : null;
};

// { kind, pr, branch, state: 'waiting' | 'holding', since } for the first in-progress job with a turn step, or null
// (job on GitHub's machines whose step is skipped, failed step, no such step, unreadable data).
export function turnOf(run, jobs) {
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (job?.status !== 'in_progress') continue;
    const step = (Array.isArray(job.steps) ? job.steps : []).find((s) => typeof s?.name === 'string' && s.name.startsWith(TURN_STEP));
    if (!step) continue;
    let state;
    let since;
    if (step.status === 'in_progress' || step.status === 'queued') {
      state = 'waiting';
      since = time(step.started_at) ?? time(job.started_at);
    } else if (step.status === 'completed' && step.conclusion === 'success') {
      state = 'holding';
      since = time(step.completed_at);
    } else return null;
    if (since === null) return null;
    const m = /PR #(\d+)/.exec(step.name);
    const pr = m ? Number(m[1]) : null;
    return { kind: pr === null ? 'branch' : 'pr', pr, branch: pr === null ? run?.head_branch ?? null : null, state, since };
  }
  return null;
}

// « la PR #629 de Pulsar Wheel » / « la suite de main de Pulsar Novae ».
export function holderText({ kind, pr, branch, project }) {
  return kind === 'pr' ? `la PR #${pr} de ${project}` : `la suite de ${branch} de ${project}`;
}

// The card of a pass waiting for the machine: the wait is told after an hour, the holder when known.
export function waitText({ since, holder, now }) {
  const minutes = (now - since) / MIN;
  const by = holder ? `, tenue par ${holderText(holder)}` : '';
  return minutes < 60 ? `En attente de la machine${by}` : `Attend la machine depuis ${humanMinutes(minutes)}${by}`;
}

// The board line of a branch suite waiting for the machine; by day the PR go first.
export function branchWaitText({ branch, since, now, night }) {
  const line = `La suite de ${branch} attend la machine depuis ${humanMinutes((now - since) / MIN)}`;
  return night ? line : `${line} : les PR passent d'abord`;
}

// Same rule as agent/scripts/machine-turn.mjs (duplicated on purpose: the command is copied alone into projects):
// the Paris hour is in [from, to), a window that may cross midnight.
export function isNight(date, { from, to }) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Paris' }).format(date));
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}
