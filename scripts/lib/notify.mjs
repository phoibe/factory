// The notifications (issue #964): the factory's robot mentions the owner on GitHub, on the card that waits for him, or
// on a card it opens (and closes) by itself for what concerns no card. What GitHub shows is the record; the factory
// states only spare reads, and are written after it: a run stopped in between, or an answer lost, never tells twice.
import { L, ROUND_RE, AGENT_MARKER } from './labels.mjs';
import { readRelaunch } from './relaunch.mjs';
import { trustedAuthor } from './trust.mjs';
import { isLostTurn } from './lock.mjs';
import { say, errorCode, FOOTER } from '../relay/shared.mjs';

// On each message that tells a wait: never a move of the card, nor the agent speaking; the panel hides it.
export const NOTIFIED_MARKER = '<!-- factory-notified -->';
export const NOTIFIED_STATE = 'notified';
export const BOT = 'github-actions[bot]';

// What each waiting label asks of the owner. Nothing else ever tells a card.
const WAITS = {
  [L.specReview]: 'Spec à valider : répondez « go » ou vos remarques.',
  [L.visualReview]: 'Captures à valider : répondez « ok » ou vos remarques.',
  [L.acceptance]: 'Recette prête : testez, puis répondez « ok » ou ce qui ne va pas.',
  [L.blocked]: "Carte bloquée : l'agent attend votre décision ou votre accord.",
  [L.grilling]: "L'agent vous pose des questions : répondez par numéro, ou « oui à tout ».",
};
export const WAIT_LABELS = Object.keys(WAITS);
export const waitText = (label) => WAITS[label];

const labelsOf = (item) => (item.labels || []).map((l) => (typeof l === 'string' ? l : l.name));

// Cards (from the open-items lists of the waiting labels) that really wait for the owner: no agent working
// on them, and no spec that starts by itself without validation.
export function waitingCards(items) {
  const out = [];
  const seen = new Set();
  for (const item of items) {
    const labels = labelsOf(item);
    if (labels.includes(L.running) || seen.has(item.number)) continue;
    let label = WAIT_LABELS.find((l) => labels.includes(l));
    if (!label) continue;
    if (label === L.specReview && labels.includes(L.autoGo)) continue;
    const saved = labels.includes(L.relaunch) ? readRelaunch(item.body) : null;
    if (saved?.planLimit) {
      // Set aside for the plan limit (issue #633): one notification for the whole pause, on its first card only.
      if (!saved.planLimit.first || !labels.includes(L.blocked)) continue;
      label = L.blocked;
    } else if (labels.includes(L.relaunch) && !saved?.blocked) continue; // answered: its launch is being retried
    seen.add(item.number);
    out.push({ number: item.number, label, url: item.html_url, title: item.title, updated_at: item.updated_at });
  }
  return out;
}

// The round of questions that waits for an answer on a card: its message's id, or null (none, or already answered).
export function openRound(comments, owner) {
  const list = comments.filter((c) => trustedAuthor(c, owner));
  const i = list.findLastIndex((c) => (c.body || '').includes(AGENT_MARKER) && ROUND_RE.test(c.body));
  return i < 0 || list.slice(i + 1).some((c) => !(c.body || '').includes(AGENT_MARKER)) ? null : list[i].id;
}

const keyNote = (key) => `<!-- factory-notified-key ${key} -->`;
const wrote = (item, author, note) => item.user?.login === author && (item.body || '').includes(note);

// Tells one wait (`key`) on card `n`, unless one of its `comments` already does. Throws when the message did not leave.
export async function tellOnCard({ gh, n, owner, key, text, comments, author = BOT }) {
  if (!comments.some((c) => wrote(c, author, keyNote(key)))) await gh.comment(n, `${NOTIFIED_MARKER}\n${keyNote(key)}\n${say(`@${owner} ${text}`)}`);
}

// One card without label (no place taken, never on the board) per kind of problem. `problems`: { kind: null once settled,
// or { title, text, level, done } }; a kind left out is not judged. `told`: { kind: level } of the last look: a new level is
// told on the open card, and a card the owner closed stays closed. `done`: settled already, told by a card closed at
// once. Returns the new `told`; a call that fails is logged, and done again at the next look (null: a `done` still owed).
export async function problemCards({ gh, owner, problems, told = {}, author = BOT, log = console.log }) {
  const next = { ...told };
  let open = null;
  for (const [kind, p] of Object.entries(problems)) {
    if (p && !p.done && told[kind] === p.level) continue; // a settled one is always looked for: its opening may not have been noted
    try {
      open ||= (await gh.listOpenIssues()) || [];
      const mark = `<!-- factory-problem ${kind} -->`;
      const cards = open.filter((i) => !i.pull_request && wrote(i, author, mark));
      const key = `${kind}@${p?.level}`;
      if (p && cards.length) await tellOnCard({ gh, n: cards[0].number, owner, key, text: p.text, author, comments: [cards[0], ...((await gh.listComments(cards[0].number)) || [])] });
      else if (p && !(p.done && told[kind])) cards.push(await gh.createIssue(p.title, `${mark}\n${keyNote(key)}\n@${owner} ${p.text}${FOOTER}`));
      if (p && !p.done) { next[kind] = p.level; continue; }
      for (const card of cards) {
        await gh.closeIssue(card.number);
        await gh.comment(card.number, say("C'est réglé : je ferme cette carte.")).catch((e) => { if (isLostTurn(e)) throw e; });
      }
      delete next[kind];
    } catch (e) {
      if (isLostTurn(e)) throw e;
      if (p?.done) next[kind] ??= null;
      log(`problem card ${kind}: next time (${errorCode(e)})`);
    }
  }
  return next;
}
