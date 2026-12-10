// Issue #783: the project's own test suites that take the dev server without waiting their turn, named in an orange
// warning of « Paramètres » › « Ce projet », with the button that asks the factory for the correction card (or its link).
import { unqueuedSuites, suiteWarning, alignCard, ALIGN_PAYLOAD } from './machine-suites.mjs';
import { effectiveMachine } from './settings.mjs';
import { errorText } from './errors.mjs';
import { $, app, el, toast, onReset, onView, shown, provide, call } from './common.mjs';
import { api } from './github.mjs';

// A project's runs are read again at most every 5 minutes.
const FRESH_MS = 5 * 60_000;
// An ask with no card after this long (the relay could not open it): the button comes back.
const ASK_MS = 10 * 60_000;
// full name → { at, suites } (suites: null while unread or after a failed read), and full name → when the correction
// was asked from this tab (the sentence shows until the card is seen on the board, or for ASK_MS at most).
const seen = new Map();
const asked = new Map();
// Bumped by a sign-out: a read that ends after it writes nothing.
let round = 0;

// The facts that make a warning possible (decision 8): private, the reservation on, the dev server chosen, and the last
// check of the server puts the project on it.
function onServer(project) {
  const c = project.config || {};
  if (!project.repo.private || c.reserveMachine === false) return false;
  const general = call('machineSettings')?.machine === 'github' ? 'github' : 'dev-server';
  if (effectiveMachine({ isPrivate: true, project: c.machine, general }) !== 'dev-server') return false;
  const m = call('machineStatus');
  return Boolean(m?.status && m.hash && m.repo === project.repo.full_name && m.status.projects?.[m.hash]?.machine === 'dev-server');
}

// The box, from memory: null when there is nothing to say.
export function suitesBox(project) {
  if (!project || !onServer(project)) return null;
  const full = project.repo.full_name;
  const found = seen.get(full)?.suites;
  if (!found?.length) return null;
  const card = alignCard(call('openIssues') || [], full.split('/')[0]);
  const tail = card ? el('a', { href: card.html_url, target: '_blank', rel: 'noopener' }, `Correction demandée : #${card.number}`)
    : asked.has(full) ? el('p', { class: 'muted small' }, 'La demande va s\'ouvrir dans ce projet d\'ici une minute.')
      : el('button', { type: 'button', class: 'secondary', onclick: () => askCorrection(project).catch(() => {}) }, 'Demander la correction');
  return el('div', { id: 'suites-alert', class: 'runner-alert suites-alert', role: 'status' },
    ...found.map((s) => el('p', { class: 'runner-alert-text' }, suiteWarning(s))), tail);
}

// Redrawn only on the project's own screen, and never under the owner's fingers (a field being typed in keeps its text).
let redraw = false;
function draw(project) {
  if (app.current !== project) return;
  if ($('rules').contains(document.activeElement) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) { redraw = true; return; }
  redraw = false;
  call('renderRules');
}
$('rules').addEventListener('focusout', () => setTimeout(() => {
  if (redraw && app.current && !$('rules').contains(document.activeElement)) draw(app.current);
}));

// Reads the project's finished runs and their jobs (never blocks anything: a failure leaves the box absent).
export async function refreshSuites(project) {
  if (!project || !onServer(project)) return;
  const full = project.repo.full_name;
  const before = seen.get(full);
  if (before && Date.now() - before.at < FRESH_MS) return;
  const mine = round;
  seen.set(full, { at: Date.now(), suites: before?.suites ?? null });
  const c = project.config || {};
  let found = null;
  try {
    const runs = (await api(`/repos/${full}/actions/runs?exclude_pull_requests=true&per_page=100`))?.workflow_runs || []; // one page: the 100 newest runs hold the newest run of every suite of main, preprod and the default branch
    found = await unqueuedSuites(runs, async (id) => (await api(`/repos/${full}/actions/runs/${id}/jobs?per_page=100`))?.jobs || [], // one page: a suite's run has a handful of jobs
      { defaultBranch: project.repo.default_branch, nonTest: Array.isArray(c.nonTestWorkflows) ? c.nonTestWorkflows : [] });
  } catch { found = null; }
  if (mine !== round) return; // signed out meanwhile
  const was = JSON.stringify(seen.get(full)?.suites ?? null);
  seen.set(full, { at: Date.now(), suites: found });
  if (JSON.stringify(found) !== was) draw(project);
}

// « Demander la correction »: the relay opens the card in the project (Task 3), once.
async function askCorrection(project) {
  const repo = project.repo;
  const session = app.token;
  asked.set(repo.full_name, Date.now());
  draw(project);
  try {
    await api(`/repos/${repo.full_name}/actions/workflows/factory.yml/dispatches`, {
      method: 'POST', body: JSON.stringify({ ref: repo.default_branch, inputs: { payload: ALIGN_PAYLOAD } }),
    });
  } catch (e) {
    if (app.token !== session) return;
    asked.delete(repo.full_name);
    if (app.current !== project) return;
    draw(project);
    if (e.status !== 401) toast(errorText(e));
  }
}

// The board read the open requests again (it keeps polling while « Paramètres » is shown), or « Paramètres » was opened:
// an asked correction ends when its card shows (its link replaces the sentence) or after ASK_MS (the button comes back),
// and the runs are read again when they are older than FRESH_MS (a suite that waited its turn since is no longer named).
function follow() {
  const project = app.current;
  if (!project) return;
  const full = project.repo.full_name;
  const at = asked.get(full);
  if (at != null && (alignCard(call('openIssues') || [], full.split('/')[0]) || Date.now() - at >= ASK_MS)) {
    asked.delete(full);
    draw(project);
  }
  if (shown().tab === 'rules') refreshSuites(project).catch(() => {});
}
provide('openIssuesRead', follow);
onView((e) => { if (e.what === 'tab' && e.tab === 'rules') follow(); });

onReset(() => {
  seen.clear(); asked.clear(); redraw = false;
  round += 1; // a read still on its way writes nothing
});
