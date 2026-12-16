// « Pile des contrôles » (issue #834): a page of its own, for all projects, opened from the top menu (« Contrôles »).
// The pass that holds the dev server, then the passes waiting for it, in the order they will start. The owner drags a
// row by its handle (or presses « Passer en tête », or the arrow keys on the handle): the panel writes the new order in
// turn-order.json on the factory's factory-runners branch, and the dev server starts the next pass in that order
// (agent/scripts/machine-turn.mjs). The pass that holds the machine is never touched.
import { toBase64 } from './lib.mjs';
import { errorText } from './errors.mjs';
import { readRunnersFile, ensureRunnersBranch, repoKey } from './machine.mjs';
import { FACTORY_REPO, $, app, el, toast, onReset, onView, setGeneralOpen, provide, call } from './common.mjs';
import { api, cachedGet, mapLimit } from './github.mjs';
import { passKeyOf, pileTurn, buildPile, moveKey, kindLabel, sinceText, waitingText, pileTitle, offPile, offPileReason, holderLate } from './pile.mjs';
import { trustedCard } from './trust.mjs';

provide('closePile', closePile);

const EVERY_MS = 30_000;
const runnersFile = (path) => readRunnersFile(api, path);
// `data`: { onQueue, holder, waiting, elsewhere, unread } as last read; `sha`: the order file's, for the next write; `seq`: the read on
// its way (a newer read or a close drops an older one); `saving`: writes on their way (a read then keeps the order shown).
const PILE_START = { from: null, timer: null, seq: 0, data: null, sha: null, failed: false, saving: 0, said: '', dragging: false, movedAt: 0 };
const pile = { ...PILE_START };
const titles = new Map(); // `owner/repo#n` -> the PR's title, read once

onReset(() => {
  closePile();
  Object.assign(pile, PILE_START);
  titles.clear();
});
onView((e) => {
  if (e.what !== 'screen') return;
  if (e.screen !== 'project-view') closePile();
  $('pile-open').hidden = e.screen !== 'project-view'; // the page lives inside the project screen, like the general page
});

function openPile(from = $('pile-open')) {
  if ($('pile-view').hidden) pile.from = from;
  call('closeGeneral'); // one page apart at a time
  setGeneralOpen(true); // a page apart: the chat's full screen leaves, as for the general page
  $('project-view').classList.add('on-general');
  $('pile-view').hidden = false;
  $('pile-open').setAttribute('aria-pressed', 'true');
  render();
  $('pile-title').focus();
  window.scrollTo(0, 0);
  load().catch(() => {});
}

function closePile(giveFocusBack = false) {
  const wasOpen = !$('pile-view').hidden;
  clearTimeout(pile.timer);
  pile.timer = null;
  pile.seq += 1;
  if (!wasOpen) return;
  $('pile-view').hidden = true;
  $('pile-open').setAttribute('aria-pressed', 'false');
  $('project-view').classList.remove('on-general');
  setGeneralOpen(false);
  if (giveFocusBack) {
    let target = pile.from?.isConnected ? pile.from : $('pile-open');
    const menu = target.closest('details'); // on a phone the top button sits inside the closed « Plus » menu
    if (menu && !menu.open) target = menu.querySelector('summary');
    target.focus();
  }
}

// ---- Reading the pile ----------------------------------------------------------------------------------------------------
// A project's passes go through the dev server's line when it is meant for the server, or sent to GitHub's machines only
// because the server is almost full (the passes already queued there go to their end).
const onServerQueue = (entry) => entry?.machine === 'dev-server' || entry?.reason === 'full';

async function passesOf(project) {
  const full = project.repo.full_name;
  const runs = (await cachedGet(`/repos/${full}/actions/runs?status=in_progress&per_page=100`)).data?.workflow_runs || []; // one page: only a handful of runs of one project are under way at once
  const turns = await mapLimit(runs, 4, async (r) => pileTurn(r, (await cachedGet(`/repos/${full}/actions/runs/${r.id}/jobs?per_page=100`)).data?.jobs)); // one page: a factory run has a handful of jobs
  const out = [];
  for (const t of turns.filter(Boolean)) {
    const pass = await passKeyOf(full, t.runId, t.attempt);
    out.push({ ...t, pass, full, project: project.repo.name, number: t.kind === 'pr' ? t.pr : null });
  }
  return out;
}

// Issue #845: the open PRs of the board's « Contrôles » column (factory:checks or factory:fixing), in every project,
// by trusted authors; null when unreadable (the page then says so, the pile itself stays).
async function checksCards(project, onQueue) {
  const full = project.repo.full_name;
  const read = (label) => cachedGet(`/repos/${full}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`).then((r) => r.data || []); // one page: a project has a handful of PRs at the checks step at once
  const lists = await Promise.all([read('factory:checks'), read('factory:fixing')]).catch(() => null);
  if (!lists) return null;
  const byNumber = new Map(lists.flat().filter((i) => i.pull_request && trustedCard(i, full.split('/')[0])).map((i) => [i.number, i]));
  return [...byNumber.values()].map((i) => ({ full, project: project.repo.name, number: i.number, title: i.title, labels: (i.labels || []).map((l) => l?.name ?? l), onQueue }));
}

async function titleOf(full, number) {
  const key = `${full}#${number}`;
  if (!titles.has(key)) titles.set(key, (await api(`/repos/${full}/pulls/${number}`).catch(() => null))?.title || null);
  return titles.get(key);
}

async function load() {
  const seq = ++pile.seq;
  const session = app.token;
  const projects = app.projects.slice();
  const startedAt = Date.now();
  clearTimeout(pile.timer);
  try {
    const [status, order] = await Promise.all([runnersFile('status.json'), runnersFile('turn-order.json')]);
    if (seq !== pile.seq || app.token !== session) return;
    // Without the server's status (never checked, or unreadable), every private project may have passes in line.
    const queued = [];
    for (const p of projects) {
      if (!p.repo.private) continue;
      if (!status.json || onServerQueue(status.json.projects?.[await repoKey(String(p.repo.id))])) queued.push(p);
    }
    const [entries, cards] = await Promise.all([
      mapLimit(queued, 3, passesOf).then((x) => x.flat()),
      mapLimit(projects, 3, (p) => checksCards(p, queued.includes(p))),
    ]);
    for (const e of entries) e.title = e.kind === 'pr' ? await titleOf(e.full, e.pr) : null;
    if (seq !== pile.seq || app.token !== session) return;
    // A move on its way, a row under the finger, or a move made since this read began: the order shown is the owner's,
    // never the file read before it was written.
    if (!pile.saving && !pile.dragging && startedAt > pile.movedAt) {
      pile.data = { onQueue: queued.length, ...buildPile(entries, order.json?.order), elsewhere: offPile(cards.filter(Boolean).flat(), entries), unread: cards.includes(null) };
      pile.sha = order.sha;
    }
    pile.failed = false;
  } catch {
    if (seq !== pile.seq || app.token !== session) return;
    pile.failed = true;
  }
  render();
  pile.timer = setTimeout(() => load().catch(() => {}), EVERY_MS);
}

// ---- Moving a pass ---------------------------------------------------------------------------------------------------------
// Writes the whole order of the passes waiting now: a pass that arrives later is not in it, so it comes after them.
async function writeOrder(order, session) {
  await ensureRunnersBranch(api);
  if (app.token !== session) return;
  const body = `${JSON.stringify({ order, at: new Date().toISOString() }, null, 2)}\n`;
  const put = (sha) => api(`/repos/${FACTORY_REPO}/contents/turn-order.json`, {
    method: 'PUT',
    body: JSON.stringify({ message: 'chore(factory): checks order from the panel', content: toBase64(body), branch: 'factory-runners', ...(sha ? { sha } : {}) }),
  });
  let res;
  try {
    res = await put(pile.sha);
  } catch (e) {
    // Written meanwhile (another tab, another move): the file's sha is read again, then the write tried once more.
    if (e?.status !== 409 && e?.status !== 422) throw e;
    const fresh = await runnersFile('turn-order.json');
    if (app.token !== session) return;
    res = await put(fresh.sha);
  }
  if (app.token === session) pile.sha = res?.content?.sha || null;
}

async function move(from, to, focusHandle = false) {
  const data = pile.data;
  if (!data || from === to || to < 0 || to >= data.waiting.length) return;
  const session = app.token;
  const before = data.waiting;
  const order = moveKey(before.map((w) => w.pass), from, to);
  pile.movedAt = Date.now();
  const moved = before[from];
  data.waiting = order.map((k) => before.find((w) => w.pass === k));
  pile.said = focusHandle ? `${pileTitle(moved)} passe en n° ${to + 1}.` : ''; // a click: the message says it
  render(moved.pass); // the focus stays with the moved row (its button may be gone)
  if (!focusHandle) toast(`« ${pileTitle(moved)} » passe en n° ${to + 1}.`); // seen, not only read out
  pile.saving += 1;
  try {
    await writeOrder(order, session);
  } catch (err) {
    if (app.token !== session || pile.data !== data) return;
    data.waiting = before;
    pile.said = '';
    render();
    toast(`L'ordre n'a pas pu être enregistré. ${errorText(err)}`);
  } finally {
    if (app.token === session) pile.saving -= 1;
  }
}

// Dragging by the handle: the row follows the finger among the others; dropped, the new place is written.
function dragFrom(handle, e) {
  const row = handle.closest('li');
  const list = row?.parentElement;
  if (!row || !list || e.button > 0) return;
  e.preventDefault();
  const start = [...list.children].indexOf(row);
  const data = pile.data;
  // On the document, not the handle: moving the row in the list would drop a pointer capture.
  row.classList.add('dragging');
  pile.dragging = true;
  const follow = (ev) => {
    const rows = [...list.children];
    for (const other of rows) {
      if (other === row) continue;
      const r = other.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      const i = rows.indexOf(other);
      const at = rows.indexOf(row);
      if (i < at && ev.clientY < mid) { list.insertBefore(row, other); break; }
      if (i > at && ev.clientY > mid) { list.insertBefore(row, other.nextSibling); break; }
    }
  };
  const drop = () => {
    document.removeEventListener('pointermove', follow);
    document.removeEventListener('pointerup', drop);
    document.removeEventListener('pointercancel', drop);
    row.classList.remove('dragging');
    pile.dragging = false;
    const end = [...list.children].indexOf(row);
    if (end !== start && pile.data === data) move(start, end).catch(() => {});
    else render();
  };
  document.addEventListener('pointermove', follow);
  document.addEventListener('pointerup', drop);
  document.addEventListener('pointercancel', drop);
}

// ---- Drawing ---------------------------------------------------------------------------------------------------------------
const GRIP = () => el('span', { class: 'pile-grip', 'aria-hidden': 'true' }, '⠿');

function holderBlock(holder, now) {
  if (!holder) return el('div', { class: 'pile-now idle' }, el('p', { class: 'pile-now-title' }, 'Aucun contrôle en cours.'));
  const late = holderLate(holder, now); // issue #852: the run on GitHub shows where it is, and may be stopped there
  return el('div', { class: `pile-now${late ? ' late' : ''}` },
    el('span', { class: 'dot on', 'aria-hidden': 'true' }),
    el('div', { class: 'pile-now-main' },
      el('p', { class: 'pile-meta' }, el('strong', {}, 'En cours'), el('span', { 'data-may-cut': '' }, holder.project), holder.number && holder.title ? el('span', {}, `#${holder.number}`) : null),
      el('p', { class: 'pile-now-title', 'data-may-cut': '' }, pileTitle(holder)),
      late ? el('p', { class: 'pile-late' }, 'Anormalement long\u00a0: les autres contrôles attendent. ', el('a', { href: `https://github.com/${holder.full}/actions/runs/${holder.runId}`, target: '_blank', rel: 'noopener' }, 'Voir sur GitHub')) : null),
    el('p', { class: 'pile-since' }, sinceText(holder.since, now)));
}

function row(w, i, now, count) {
  const title = pileTitle(w);
  return el('li', { class: 'pile-row', 'data-pass': w.pass },
    el('button', {
      type: 'button', class: 'pile-handle', 'aria-label': `Déplacer « ${title} », n° ${i + 1} sur ${count}`, 'aria-describedby': 'pile-help',
      onpointerdown: (e) => dragFrom(e.currentTarget, e),
      onkeydown: (e) => {
        const to = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: count - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        move(i, to, true).catch(() => {});
      },
    }, GRIP()),
    el('span', { class: 'pile-rank' }, String(i + 1)),
    el('div', { class: 'pile-main' },
      el('p', { class: 'pile-title', 'data-may-cut': '' }, title),
      el('p', { class: 'pile-meta' },
        el('span', { 'data-may-cut': '' }, w.project),
        w.number && w.title ? el('span', {}, `#${w.number}`) : null, // « Demande #12 » says it already
        w.kind === 'deploy' ? null : el('span', { class: 'pile-kind' }, kindLabel(w.kind)), // its title says it
        el('span', { 'data-time': '' }, waitingText(w.since, now)))),
    i > 0 ? el('button', { type: 'button', class: 'secondary small-btn pile-top', onclick: () => move(i, 0).catch(() => {}) }, 'Passer en tête') : null);
}

// Issue #845: the PRs at the checks step that the pile does not hold, each with the reason.
function elsewhereBlock({ elsewhere: list, unread }) {
  const failed = unread ? [el('p', { class: 'muted small' }, 'Certaines demandes à l\'étape Contrôles n\'ont pas pu être lues. Nouvel essai dans 30 secondes.')] : [];
  if (!list.length) return failed;
  return [
    el('h2', { class: 'pile-next pile-off-title' }, 'Hors de la pile', el('span', { class: 'count' }, String(list.length))),
    el('ul', { class: 'pile-list pile-off' }, ...list.map((c) => el('li', { class: 'pile-off-row' },
      el('div', { class: 'pile-main' },
        el('p', { class: 'pile-title', 'data-may-cut': '' }, c.title || `Demande #${c.number}`),
        el('p', { class: 'pile-meta' },
          el('span', { 'data-may-cut': '' }, c.project),
          el('span', {}, `#${c.number}`),
          el('span', {}, offPileReason(c.why, c.by))))))),
    ...failed,
  ];
}

function render(focusPass = null) {
  if ($('pile-view').hidden || pile.dragging) return;
  const now = Date.now();
  const data = pile.data;
  const parts = [];
  if (!data) {
    parts.push(el('p', { class: 'muted' }, pile.failed ? 'Impossible de lire la pile pour l\'instant. Nouvel essai dans 30 secondes.' : 'Chargement…'));
  } else if (!data.onQueue) {
    parts.push(el('p', { class: 'pile-empty' }, 'Le serveur de dev ne fait pas de contrôles pour l\'instant\u00a0: ils passent sur les machines GitHub, sans attendre.'));
    parts.push(...elsewhereBlock(data));
  } else {
    parts.push(holderBlock(data.holder, now));
    parts.push(el('h2', { class: 'pile-next' }, 'À suivre', el('span', { class: 'count' }, String(data.waiting.length))));
    if (!data.waiting.length) parts.push(el('p', { class: 'pile-empty' }, 'Aucun contrôle n\'attend la machine.'));
    else {
      parts.push(el('ol', { class: 'pile-list' }, ...data.waiting.map((w, i) => row(w, i, now, data.waiting.length))));
      parts.push(el('p', { id: 'pile-help', class: 'muted small' }, 'Glissez une ligne par sa poignée pour changer l\'ordre. Le contrôle en cours n\'est jamais interrompu.',
        el('span', { class: 'visually-hidden' }, ' Au clavier\u00a0: flèches haut et bas sur la poignée.')));
    }
    parts.push(...elsewhereBlock(data));
    if (pile.failed) parts.push(el('p', { class: 'muted small' }, 'Pile non mise à jour\u00a0: GitHub ne répond pas, nouvel essai dans 30 secondes.'));
  }
  $('pile').toggleAttribute('aria-busy', !data);
  $('pile').replaceChildren(...parts);
  $('pile-said').textContent = pile.said;
  pile.said = '';
  if (focusPass) $('pile').querySelector(`li[data-pass="${focusPass}"] .pile-handle`)?.focus();
}

$('pile-open').addEventListener('click', () => { try { openPile($('pile-open')); } catch (err) { toast(errorText(err)); } });
$('pile-back').addEventListener('click', () => closePile(true));
