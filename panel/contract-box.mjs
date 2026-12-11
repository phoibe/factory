// Issue #794: « Mettre ce projet au contrat » in « Paramètres › Ce projet ». The relay opens the request once in every
// project it follows (scripts/relay/contract.mjs); the button only asks for it sooner. Once it exists, open or closed,
// its link replaces the button: it is never opened twice. The relay keeps its number in a factory state
// (refs/factory/state-contract, whose commit message is { card, started }): read here, never written.
import { contractCard, CONTRACT_PAYLOAD } from './contract.mjs';
import { errorText } from './errors.mjs';
import { $, app, el, toast, onReset, onView, shown, provide, call, FACTORY_REPO } from './common.mjs';
import { api } from './github.mjs';

// The factory's own repository follows its contract by itself: no box there.
const FACTORY = FACTORY_REPO;
// A project's state is read again at most every 5 minutes.
const FRESH_MS = 5 * 60_000;
// An ask with no card after this long (the project was not up to date yet): the button comes back.
const ASK_MS = 10 * 60_000;
// full name → { at, card } (card: the number the relay remembers, or null), and full name → when it was asked from this tab.
const seen = new Map();
const asked = new Map();
// Bumped by a sign-out: a read that ends after it writes nothing.
let round = 0;

const cardOf = (full) => {
  const open = contractCard(call('openIssues') || [], full.split('/')[0]);
  return open?.number ?? seen.get(full)?.card ?? null;
};

// The box, from memory: null for the factory itself.
export function contractBox(project) {
  if (!project || project.repo.full_name.toLowerCase() === FACTORY) return null;
  const full = project.repo.full_name;
  const n = cardOf(full);
  const tail = Number.isInteger(n)
    ? el('a', { href: `https://github.com/${full}/issues/${n}`, target: '_blank', rel: 'noopener' }, `Mise au contrat : #${n}`)
    : asked.has(full) ? el('p', { class: 'muted small' }, 'Demandé : elle s\'ouvrira dès que ce projet aura la dernière version de la factory.')
      : el('button', { type: 'button', class: 'secondary', onclick: () => askContract(project).catch(() => {}) }, 'Mettre ce projet au contrat');
  return el('fieldset', { id: 'contract-box', class: 'contract-box' }, el('legend', {}, 'Contrat de la factory'),
    el('div', { class: 'row' }, el('p', { class: 'muted small' }, 'Les règles communes à tous les projets, appliquées une fois à celui-ci par une demande.')),
    el('div', { class: 'row' }, tail));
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

// The number the relay remembers (never blocks anything: a failure leaves the button).
export async function refreshContract(project) {
  if (!project || project.repo.full_name.toLowerCase() === FACTORY) return;
  const full = project.repo.full_name;
  const before = seen.get(full);
  if (before && Date.now() - before.at < FRESH_MS) return;
  const mine = round;
  seen.set(full, { at: Date.now(), card: before?.card ?? null });
  let card = null;
  try {
    const ref = await api(`/repos/${full}/git/ref/factory/state-contract`, { cache: 'no-store' }).catch((e) => { if (e?.status === 404) return null; throw e; });
    if (mine !== round) return; // signed out meanwhile
    if (ref?.object?.sha) {
      const commit = await api(`/repos/${full}/git/commits/${ref.object.sha}`);
      const state = JSON.parse(commit?.message || 'null');
      if (Number.isInteger(state?.card) && state.card > 0) card = state.card;
    }
  } catch { card = before?.card ?? null; }
  if (mine !== round) return; // signed out meanwhile
  const was = seen.get(full)?.card ?? null;
  seen.set(full, { at: Date.now(), card });
  if (card !== was) draw(project);
}

// « Mettre ce projet au contrat »: the relay opens the card in the project, unless one is already there.
async function askContract(project) {
  const repo = project.repo;
  const session = app.token;
  asked.set(repo.full_name, Date.now());
  draw(project);
  try {
    await api(`/repos/${repo.full_name}/actions/workflows/factory.yml/dispatches`, {
      method: 'POST', body: JSON.stringify({ ref: repo.default_branch, inputs: { payload: CONTRACT_PAYLOAD } }),
    });
  } catch (e) {
    if (app.token !== session) return;
    asked.delete(repo.full_name);
    if (app.current !== project) return;
    draw(project);
    if (e.status !== 401) toast(errorText(e));
  }
}

// The board read the open requests again, or « Paramètres » was opened: an ask ends when its card shows (its link
// replaces the sentence) or after ASK_MS (the button comes back), and the state is read again when older than FRESH_MS.
function follow() {
  const project = app.current;
  if (!project) return;
  const full = project.repo.full_name;
  const at = asked.get(full);
  if (at != null && (Number.isInteger(cardOf(full)) || Date.now() - at >= ASK_MS)) {
    asked.delete(full);
    draw(project);
  }
  if (shown().tab === 'rules') refreshContract(project).catch(() => {});
}
provide('contractIssuesRead', follow);
onView((e) => { if (e.what === 'tab' && e.tab === 'rules') follow(); });

onReset(() => {
  seen.clear(); asked.clear(); redraw = false;
  round += 1; // a read still on its way writes nothing
});
