// Pure helpers for the live board (tested in test/panel-live.test.mjs).
import { COLUMNS, columnFor } from './lib.mjs';
import { humanMinutes, rangeText } from './eta.mjs';
import { readRelaunch } from './relaunch.mjs';
import { retriedState, frozenLine } from './frozen.mjs';
import { readChecked, rerunCardText } from './checked.mjs';

// Issue #383: the card's launch failed for a moment and the factory starts it again by itself. An answered blocked card
// counts too; only a launch given up after 3 hours (or refused by a setting) waits for the owner. A card set aside by
// the plan limit (issue #633) is not relaunched at a time of its own: see planLimitWaits.
export const relaunchWaits = (item) => {
  if (!(item.labels || []).includes('factory:relaunch')) return false;
  const state = readRelaunch(item.body);
  return !state?.blocked && !state?.planLimit;
};

// Issue #633: the card (or the PR copy of its state) set aside because Claude refused a model for the plan limit;
// its saved state, or null.
export function planLimitWaits(item) {
  if (!(item.labels || []).includes('factory:relaunch')) return null;
  const state = readRelaunch(item.body);
  return state?.planLimit ? state : null;
}

// Issue #779: « Contrôles relancés : la n° 12 est passée », on a checks card the merge sent back to its checks, until
// they report (the relay then drops the reason from the note). Never while an agent works on it.
export function rerunLine(item, { lane, running } = {}) {
  if (!item?.pull_request || item.column !== 'checks' || lane !== 'working' || running) return null;
  const note = readChecked(item.body);
  return note?.merging && note.why ? rerunCardText(note.why) : null;
}

// Issue #754: « Relancée automatiquement à 21h43 (essai 2 sur 3) », the card line of a stage the guard started again,
// or null. Only on a card at work (lane « working ») or a release, never while an agent works on it. A PR's note counts
// only for the commit it names: `head` is the PR's current head sha (null while unknown: no line rather than a stale one,
// as after a new commit). A release card is a request, with no head to compare.
export function retriedLine(item, { lane, running, head, timeZone } = {}) {
  if (running || (lane !== 'working' && item.column !== 'release')) return null;
  const state = retriedState(item.body);
  if (!state) return null;
  if (item.pull_request && (!head || (state.sha ?? state.check?.sha) !== head)) return null;
  return frozenLine(state, timeZone);
}

const STEPS = [
  { id: 'grilling', name: 'Questions' },
  { id: 'spec', name: 'Spec' },
  { id: 'building', name: 'Construction' },
  { id: 'visual', name: 'Captures' },
  { id: 'checks', name: 'Contrôles' },
  { id: 'acceptance', name: 'Recette' },
];
const ACTIONS = {
  grilling: 'Répondez aux questions',
  spec: 'Validez la spec',
  visual: 'Validez les captures',
  acceptance: 'Testez l\'aperçu',
  blocked: "Débloquez l'agent",
};

// The steps an item goes through. Bugs, general reviews and stack sheets have no questions and no spec.
export function stepsFor(labels) {
  return ['factory:bug', 'factory:audit', 'factory:ui-polish', 'factory:stack', 'factory:hunt'].some((l) => labels.includes(l)) ? STEPS.slice(2) : STEPS;
}

// Where the card stands in its flow, or null when it cannot be told (a blocked item with no other state).
export function progress(item) {
  const steps = stepsFor(item.labels);
  let col = item.column;
  if (col === 'blocked') col = columnFor(item.labels.filter((l) => l !== 'factory:blocked'));
  if (col === 'queued') col = 'building'; // queued means the spec is approved and the build waits for a slot
  const index = steps.findIndex((s) => s.id === col);
  return index < 0 ? null : { index, total: steps.length, name: steps[index].name };
}

// 'yours' (waits for the owner), 'working' (agents or machines are on it) or 'queued'.
// A blocked card that only waits for the merge of other requests (`waits`, issue #298) waits in the queue lane:
// it starts again by itself, nothing is asked of the owner.
export function laneFor(item) {
  if (item.column === 'queued') return 'queued';
  if (item.column === 'release') return 'working'; // issue #370: a release in progress sits with the agents' work
  if (item.labels.includes('factory:running')) return 'working';
  // Issue #383: its launch failed for a moment, the factory relaunches it alone (until blocked after 3 hours).
  if (relaunchWaits(item)) return 'working';
  // Issue #633: only the first card of a plan limit waits for your answer (it rang); the others start again with it,
  // nothing is asked of you: in the queue when blocked, with the work in progress otherwise (a held fix).
  const limit = planLimitWaits(item)?.planLimit;
  if (limit && !limit.first) return item.column === 'blocked' ? 'queued' : 'working';
  if (item.column === 'blocked' && item.waits?.length) return 'queued';
  return COLUMNS.find((c) => c.id === item.column)?.yours ? 'yours' : 'working';
}

export const actionFor = (column) => ACTIONS[column] || null;

// Issue #674: past this long without a sign of life, an agent whose card waits for the owner has stopped and only left
// its lock behind (the relay frees it on a later event: early once the agent handed its PR to the checks, otherwise
// when the lock is old, scripts/relay/state.mjs). Same delay as ALIVE_MINUTES in scripts/relay/shared.mjs (the
// panel cannot import it): the sign of life beats every 10 minutes while the agent works.
export const QUIET_MINUTES = 30;

// The card's last sign of life (ms): its agent's note (aliveFrom), or the start of its lock when later (a new run on
// an old note). Null when the card has no note: nothing is known, the board shows the lock as before.
export function lastSign(alive, events, number) {
  if (alive == null) return null;
  const lock = (events || []).filter((e) => e.issue?.number === number && e.event === 'labeled' && e.label?.name === 'factory:running')
    .map((e) => Date.parse(e.created_at)).filter(Number.isFinite);
  return Math.max(alive, ...lock);
}

// True when the card carries the agent's lock but waits for the owner (questions, spec, captures, recette, blocked)
// and its agent gave no sign of life for QUIET_MINUTES: the board shows the owner's turn, not « Un agent travaille ».
export function agentQuiet(card, sign, now) {
  if (!(card.labels || []).includes('factory:running') || sign == null) return false;
  if (!COLUMNS.find((c) => c.id === card.column)?.yours) return false;
  return now - sign > QUIET_MINUTES * 60_000;
}

// Issue #722: « En attente de la n° 12 · Ajouter un compte » (one request, its title when known), « En attente des n° 12
// et 15 », « En attente des n° 12, 15 et 18 » (no titles), in pieces: strings and the links { number, text } to the
// awaited requests (« n° 12 » alone, each number alone from two on). Joined, the texts give the label.
export function waitsParts(waits, titles = new Map()) {
  if (waits.length === 1) {
    const title = titles.get(waits[0]);
    return ['En attente de la ', { number: waits[0], text: `n° ${waits[0]}` }, ...(title ? [` · ${title}`] : [])];
  }
  const parts = ['En attente des n° '];
  waits.forEach((n, i) => {
    if (i) parts.push(i === waits.length - 1 ? ' et ' : ', ');
    parts.push({ number: n, text: String(n) });
  });
  return parts;
}
export const waitsText = (waits, titles = new Map()) => waitsParts(waits, titles).map((p) => (typeof p === 'string' ? p : p.text)).join('');

// The card's time line. `waitsMerged`: all its requests are in « Terminé », the factory is about to resume it.
export const waitsEta = (c) => (c.waitsMerged ? 'Reprise imminente' : `Repart seule dès ${c.waits.length > 1 ? 'leur' : 'sa'} fusion`);

// The awaited requests not merged yet, from the « Terminé » items (a request or its PR merged; one closed by the
// agent without a merge does not count).
export function stillWaited(waits, done) {
  const merged = new Set((done || []).filter((d) => !d.reason).flatMap((d) => [d.number, d.issue]));
  return (waits || []).filter((n) => !merged.has(n));
}

// Cards whose column changed since the previous refresh (prev: Map number -> column, null on first load).
export function moves(prev, cards) {
  if (!prev) return [];
  return cards
    .filter((c) => prev.has(c.number) && prev.get(c.number) !== c.column)
    .map((c) => ({ number: c.number, title: c.title, from: prev.get(c.number), to: c.column }));
}

export function agoText(ms) {
  const s = Math.round(ms / 1000);
  if (s < 10) return "à l'instant";
  if (s < 60) return `il y a ${s} s`;
  return `il y a ${Math.floor(s / 60)} min`;
}

// Text of the « En direct » line. It must never be empty: the line changes height when its text arrives,
// which pushes every card down after they were measured for the slide animation. `ms` null: the project was never read yet.
export function statusText(failures, ms) {
  if (failures > 0) return 'Connexion à GitHub perdue · nouvel essai automatique';
  return ms == null ? 'En direct · mise à jour…' : `En direct · à jour ${agoText(ms)}`;
}

// Milliseconds between two refreshes: 8 s when the owner is active, 30 s when idle, doubled after each failure, at most 5 min.
export const pollDelay = (failures, idle = false) => Math.min((idle ? 30_000 : 8_000) * 2 ** failures, 300_000);

export const IDLE_AFTER = 120_000;
// A hidden browser tab is idle by definition: it keeps polling, at the calm rhythm.
export const isIdle = (lastActivity, now, hidden = false) => hidden || now - lastActivity >= IDLE_AFTER;

// Compares two Maps number -> signature (null = nothing drawn yet).
export function cardChanges(prev, next) {
  const added = [], removed = [], changed = [];
  for (const [n, sig] of next) {
    if (!prev || !prev.has(n)) added.push(n);
    else if (prev.get(n) !== sig) changed.push(n);
  }
  if (prev) for (const n of prev.keys()) if (!next.has(n)) removed.push(n);
  return { added, removed, changed };
}

// A card's HTML without the text of its time elements (marked data-time): a clock moving is not a change of the card.
export const withoutTimes = (html) => html.replace(/(<(\w+)\b[^>]*\bdata-time\b[^>]*>)[^<]*(<\/\2>)/g, '$1$3');

// Copies the text of each time element of `fresh` onto the matching one of `old`, in place.
export function syncTimes(old, fresh) {
  const a = old.querySelectorAll('[data-time]'), b = fresh.querySelectorAll('[data-time]');
  a.forEach((node, i) => { if (b[i] && node.textContent !== b[i].textContent) node.textContent = b[i].textContent; });
}

// One short line about time, from estimate() in eta.mjs.
export function timeLine(e) {
  if (e.status === 'queued') return "Démarre dès qu'une place se libère";
  if (e.status === 'yours') return `Ensuite ~${humanMinutes(e.total)} de travail des agents`;
  // Issue #770: past the expected end, the board's own figure of what is left (never a promise of a new one).
  if (e.overrun) return `Plus long que prévu · encore environ ${humanMinutes(e.next)}`;
  const text = rangeText(e.nextLow, e.nextHigh);
  return `${text[0].toUpperCase()}${text.slice(1)} avant la suite`;
}

// Issue #770: the phase of a build, as the card's step line names it (« Étape 3/6 · Construction · relecture »).
export const PHASE_WORDS = { plan: 'plan', ecriture: 'écriture', relecture: 'relecture', captures: 'captures' };
export function stepName(p, { upcoming = false, phase = null } = {}) {
  const word = Object.hasOwn(PHASE_WORDS, phase ?? '') ? ` · ${PHASE_WORDS[phase]}` : '';
  return `Étape ${p.index + 1}/${p.total} · ${p.name}${word}${upcoming ? ' à venir' : ''}`;
}

// What waits for the owner, oldest wait first. reply 'go' = a plain « go » answers it (the spec), 'ok' = a plain « ok »
// answers it (the captures, the recette), 'all' = a plain « oui à tout » answers it (a questions card whose agent round
// proposes it, `offersAll`, issue #620); 'open' = needs text or a look.
const REPLIES = { spec: 'go', visual: 'ok', acceptance: 'ok' };
const replyFor = (c) => REPLIES[c.column] || (c.column === 'grilling' && c.offersAll ? 'all' : 'open');
export function yoursList(cards) {
  return cards
    .filter((c) => laneFor(c) === 'yours')
    .sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at))
    .map((c) => ({ ...c, reply: replyFor(c) }));
}

// Issue #620: true when the agent's last message on a card (oldest first, factory notes of strangers already taken out
// by trustNotes) proposes « oui à tout », as every round of questions ends. Only the agent's own messages count (its
// marker, from a trusted author); the phone alert the factory adds after a round is not a new message of the agent.
const AGENT = '<!-- factory-agent -->';
const YES_TO_ALL = /«\s*oui à tout\s*»/i;
// Nor are the factory's session note (edited or created at each launch of the agent) and an estimate the agent posts
// alone (a size, no question; the spec carries one too, and is a new message).
const notAMessage = (body) => body.includes('<!-- factory-notified -->') || body.includes('<!-- factory-session -->')
  || (body.includes('<!-- factory-estimate') && !body.includes('<!-- factory-spec -->') && !YES_TO_ALL.test(body) && !body.includes('?'));
// `yesToAllRound` gives that message's id (each new round gets a fresh button), or null.
export function yesToAllRound(comments) {
  const last = [...(comments || [])].reverse().find((c) => !c?.untrusted && String(c?.body || '').includes(AGENT) && !notAMessage(String(c.body)));
  return last && YES_TO_ALL.test(String(last.body)) ? String(last.id ?? last.created_at ?? 'round') : null;
}
export const offersYesToAll = (comments) => yesToAllRound(comments) != null;

// Issue #722: when the agent last handed the card back to the owner (ms): its last real message (a question, the spec,
// its captures…), under the same rules as yesToAllRound. Null when there is none.
export function handedBackAt(comments) {
  const last = [...(comments || [])].reverse().find((c) => !c?.untrusted && String(c?.body || '').includes(AGENT) && !notAMessage(String(c.body)));
  const t = last ? Date.parse(last.created_at) : NaN;
  return Number.isFinite(t) ? t : null;
}

// A card slides only when it moved by a real distance. A text that changes length ("il y a 2 min" → "il y a 3 min")
// shifts the cards below by a few pixels: that must not animate.
export const SLIDE_MIN_PX = 8;
export const shouldSlide = (a, b) => Math.abs(a.top - b.top) >= SLIDE_MIN_PX || Math.abs(a.left - b.left) >= SLIDE_MIN_PX;

// What says a card may have new comments: GitHub moves `updated_at` and the count on each new message.
export const cardSig = (card) => `${card.updated_at || ''}|${card.comments || 0}`;

// True when the board must read the card's comments again (seen: its cardSig at the last read).
// A running card's session note and a Vercel bot's preview comment are edited in place, which may not move the
// card: those are read at every refresh (an unchanged answer is a free 304 thanks to the ETag).
export function commentsStale(card, seen, { preview = null } = {}) {
  if (seen !== cardSig(card)) return true;
  if ((card.labels || []).includes('factory:running')) return true;
  return Boolean(card.pull_request) && !preview;
}
