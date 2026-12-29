import { toBase64 } from './lib.mjs';
import { LABEL as CHAT_LABEL, ASK, ATTACHMENTS_BRANCH, CHAT_BRANCH, chatMessages, chatStatus, titleFrom, markdown, serverUnread, isUnread, unreadCount, unreadLabel, seenOf, markSeenIn, safeGithubUrl, imagePath, imageBlock, ndjson, serverMessages, chatList, sortChats, STEP, liveStep, USUAL, SLOW_STEP, slowStep, publicNotice, FALLBACK_SAID, LIVE_WAKE_MS, liveDown, contextBlock, contextMessages, READ_TOKEN_KEY, readTokenUrl, WRITABLE_TOKEN, CLASSIC_TOKEN, WRITE_PROBES, NO_SHA, probeUrl, fineGrained, hasScopes, probeSaysWritable, PROBE_RIGHTS, readTokenProblem, newConversation, addExchange, upsertIndex, issueRequest, conversationId, defaultConversation, githubBusy, wantedIssues, elapsed, waitingSince, quoteParts, decideProposal, decisionComment, cardTag, openRequests, finishesConversation, endedComment, endedBy, endedSaid, createdMarks, MAX_IMAGES, UNSENT_TITLE, TOKEN_REFUSED, ANSWER_CUT, agentRefusal, UNSENT_AWAY, unsentKey, failureKind, unsentBox, mergeDraft, toastBottom } from './chat.mjs';
import { trustNotes } from './trust.mjs';
import { httpError, errorText, saidError } from './errors.mjs';
import { $, store, app, isPhone, el, toast, copyButton, onToast, onReset, sessionExpired, onUnsaved, onView, shown, selectTab, call, provide, showRefusal, FACTORY_REPO } from './common.mjs';
import { API, guardRead, api, branchJson, contentsJson } from './github.mjs';

// Opening « Agent » on a computer puts the cursor where there is something to type (issue #489): the read token
// while it is missing, the message box otherwise. Never on a phone: the keyboard would hide half the screen.
function focusChat() {
  if (!matchMedia('(pointer: fine)').matches) return;
  const field = $(needsReadToken() ? 'read-token' : 'chat-input');
  field.focus({ preventScroll: true }); // the browser would centre it, pushing the tabs off a short screen
  // A laptop screen can leave the box just below the fold: show it whole, with its focus ring.
  (field.closest('.composer') || field).scrollIntoView({ block: 'nearest' });
}

// Issue #473: the « Agent » tab at the usual width, or full screen (only the top bar and the project list stay).
// Never remembered: a reload opens it at the usual width.
function setChatFull(on) {
  document.body.classList.toggle('chat-fullscreen', on);
  const label = on ? 'Largeur normale' : 'Plein écran';
  $('chat-full').setAttribute('aria-label', label);
  $('chat-full').title = label;
  fitChat();
}
$('chat-full').addEventListener('click', () => setChatFull(!document.body.classList.contains('chat-fullscreen')));
// The full screen exists on a computer only: shrinking the window to a phone's width ends it.
matchMedia('(max-width: 700px)').addEventListener('change', (e) => { if (e.matches && document.body.classList.contains('chat-fullscreen')) setChatFull(false); });
// Échap leaves the full screen, unless it is closing a window opened over it (an enlarged image, a dialog).
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || !document.body.classList.contains('chat-fullscreen') || document.querySelector('dialog[open]')) return;
  setChatFull(false);
});

function fitChat() {
  const box = $('chat');
  if (box.hidden) return;
  box.style.setProperty('--chat-top', `${Math.max(0, box.getBoundingClientRect().top + scrollY)}px`);
}
addEventListener('resize', fitChat);
if ('ResizeObserver' in window) {
  const watch = new ResizeObserver(() => fitChat());
  // The card « Refaites votre jeton » and its saved line sit above the frame (issue #737): it gets shorter under them.
  for (const n of document.querySelectorAll('.top, .project-head, .tabs, #chat-key-card, #chat-key-saved')) watch.observe(n);
}

// ---- Agent (chat) -------------------------------------------------------------------------------
// A chat with the agent. Two paths (issue #642):
// - the live chat (discussion en direct), the normal path: the chat server (server/chat on Modal, address in
//   chat-server.json) streams the answer back within seconds, saying each step; its conversations are JSON files on
//   the project's `factory-chat` branch (string ids), read again every 30 s with ETags (issue #563: an unchanged one
//   is a free « 304 »);
// - the slow path (chemin lent): a `factory:question` issue (its number) that wakes the agent's routine (a minute or
//   more). It is the live chat's automatic fallback when the chat server does not answer, and the whole tab without
//   a chat server. While an answer is awaited it is checked every 4 s, otherwise every 15 s, with ETags.
// The list mixes both by date. A slow conversation carries on by the slow path (issue #949); a new one is live.
// Either way the owner only ever sees the chat.
const EXAMPLES = [
  'Que se passe-t-il si je ferme l\'appli au milieu d\'une saisie ?',
  'Je voudrais pouvoir exporter mes données.',
  'Le bouton « Enregistrer » ne réagit pas sur mon téléphone.',
];
// Issue #535: the conversations to put away once the agent's turn is over (id → what to say), kept in the browser so
// that a reload, another conversation or another project on the way does not lose them.
const LATER_KEY = 'factory.chat.later';
function laterMarks(repo) {
  const key = `${LATER_KEY}.${repo}`;
  // Read again at each use: another tab of the board may have added or used up one meanwhile.
  const read = () => {
    try {
      const saved = JSON.parse(store.get(key) || '[]');
      return new Map(Array.isArray(saved) ? saved.filter((e) => Array.isArray(e) && e.length === 2) : []);
    } catch { return new Map(); }
  };
  const save = (marks) => (marks.size ? store.set(key, JSON.stringify([...marks])) : store.del(key));
  return {
    has: (id) => read().has(id),
    get: (id) => read().get(id),
    set: (id, said) => { const marks = read(); marks.set(id, said); save(marks); },
    delete: (id) => { const marks = read(); if (marks.delete(id)) save(marks); },
    ids: () => [...read().keys()],
  };
}

const chat = { error: false, repo: null, list: null, open: null, issue: null, comments: [], etags: new Map(), timer: null, busy: false, pending: null, seen: {}, files: [], images: new Map(), conv: null, live: null, badge: null, run: null, decided: new Map(), deciding: new Set(), refused: new Map(), later: laterMarks(null), created: createdMarks(store, null), recording: false, unsent: unsentBox(), fellBack: new Map(), moving: new Set(), session: {} };

// Issue #737: the live chat exists when the deployment published chat-server.json (liveChat); its address is known
// once the secret key is read (liveAddress, screen-chat-key.mjs). Meanwhile messages leave by the slow path.
const liveChat = () => call('chatKey').configured;
const liveAddress = () => call('chatKey').address;
// Issue #665: the project list reads the other projects' chat index only when a chat server exists.
provide('chatServer', () => liveChat());
// The key was read (or the deploy of a new one is online): the card, the composer and the conversation drawn again.
provide('chatKeyChanged', () => {
  if (!app.current || !chat.repo) return;
  // The card « Refaites votre jeton » has no full-screen button either: it shows at the usual width.
  if (call('chatKey').state === 'no-right' && document.body.classList.contains('chat-fullscreen')) setChatFull(false);
  if (chatAway()) return void drawReadTokenCard();
  openChat();
  // The read-token card appears only now: the cursor goes in its field, as when it shows at once.
  if (needsReadToken() && !$('chat-setup').contains(document.activeElement)) focusChat();
});

export function resetChat() {
  clearTimeout(chat.timer);
  // A send still running belongs to the project the owner just left: it finishes without touching the screen.
  Object.assign(chat, { error: false, repo: app.current.repo.full_name, list: null, open: null, issue: null, comments: [], etags: new Map(), pending: null, conv: null, live: null, badge: null, run: null, sending: false, files: [], deciding: new Set(), refused: new Map(), later: laterMarks(app.current.repo.full_name), created: createdMarks(store, app.current.repo.full_name), unsent: unsentBox(), fellBack: new Map() });
  // A request made here whose choice is not recorded yet shows « Créée » with its link (review #556).
  chat.decided = new Map(chat.created.entries());
  $('chat-send').disabled = false;
  $('chat-public').hidden = !($('chat-public').textContent = publicNotice(app.current.repo) || ''); // issue #870: none on a private project
  // A draft belongs to the project it was written for.
  $('chat-input').value = '';
  drawPendingImages();
  autosize();
  chat.seen = seenOf(store, chat.repo);
  $('chat').classList.remove('viewing');
  // The new project's count as the project list knows it (issue #665): tab and list agree from the first frame.
  // chat.badge stays null: nothing is read out for it.
  paintBadge(call('unreadOf', chat.repo) || 0);
  if (shown().tab === 'chat') openChat(); else scheduleChat(2000);
}

function markSeen(issue) {
  markFor(chat.repo, issue.number, issue.comments || 0);
}

// Issues #664, #665: the one way a read mark is written, on the project it belongs to whichever project is on screen
// when a write to it ends. Its stored marks are updated (the project list reads them); on that project (or back on
// it), the marks on screen too, which stay right even where the browser keeps nothing.
const marksOf = (repo) => (chat.repo === repo ? chat.seen : seenOf(store, repo));
function markFor(repo, key, value) {
  if (!app.token) return; // signed out meanwhile (review #813): no mark names a private project in this browser any more
  if (chat.repo === repo) chat.seen[key] = value;
  markSeenIn(store, repo, key, value);
}
// The owner's own comment on a slow conversation: already seen, never a « new answer ».
function ownComment(repo, n) {
  const count = marksOf(repo)[n];
  if (count != null) markFor(repo, n, count + 1);
}
// A mark written after the owner left its project: the project list counts it again. Back there already, the chat
// list is read again at once, since it was read without that conversation (else its badge would wait 30 s).
function markedAway(repo) {
  call('wakeDots');
  if (chat.repo !== repo) return;
  drawChatList();
  scheduleChat(0);
}

// Instant mode: the time of the conversation whose answer is on screen.
function markServerSeen(id, updated) {
  markFor(chat.repo, id, updated);
}

// The open conversation is on screen: the Agent tab is shown and, on a phone, the thread rather than the list.
// The general page hides the tabs with CSS only: while it is open, the chat is not on screen (review #556).
const chatAway = () => shown().tab !== 'chat' || shown().general;
const threadShown = () => !chatAway() && (!matchMedia('(max-width: 700px)').matches || $('chat').classList.contains('viewing'));

// A slow conversation (an issue) has a number for key; a live one a string id.
const slowKey = (key) => typeof key === 'number';

// A slow conversation's messages, every page until an empty one (never from the count GitHub announced, review #865).
async function allComments(repo, n) {
  const comments = [];
  for (let p = 1; ; p++) {
    const page = await chatGet(`/repos/${repo}/issues/${n}/comments?per_page=100&page=${p}`);
    if (!page?.length) return comments;
    comments.push(...trustNotes(page, repo.split('/')[0]));
  }
}

async function chatGet(path) {
  const cache = chat.etags; // this project's: the owner may open another one before the answer (#581)
  const hit = cache.get(path);
  const res = await fetch(API + path, {
    cache: 'no-store',
    headers: { authorization: `Bearer ${app.token}`, accept: 'application/vnd.github+json', ...(hit ? { 'if-none-match': hit.etag } : {}) },
  });
  // Issue #738: an unchanged answer is checked again (rights may have been taken away since), from the raw copy kept.
  if (res.status === 304 && hit) { hit.data = await guardRead(path, hit.raw); return hit.data; }
  if (res.status === 401) sessionExpired();
  if (!res.ok) throw httpError(res.status, (await res.json().catch(() => ({}))).message);
  const raw = await res.json();
  const data = await guardRead(path, raw);
  const etag = res.headers.get('etag');
  if (etag) cache.set(path, { etag, raw, data });
  return data;
}

// Instant mode needs the read-only token: without it the « Agent » tab shows only the card that asks for it.
// One card at a time (issue #737): asked for only once the chat server's address is known.
const needsReadToken = () => Boolean(liveAddress()) && !app.readToken;
function drawReadTokenCard() {
  const needed = needsReadToken();
  $('chat').classList.toggle('needs-token', needed);
  // Issue #473: the card has no full-screen button, so never leave the owner in full screen without a way out.
  if (needed && document.body.classList.contains('chat-fullscreen')) setChatFull(false);
  $('chat-setup').hidden = !needed;
  $('read-token-link').href = readTokenUrl(isPhone());
  return needed;
}

// Forgets a read token the chat server refused (expired, deleted, or one that can write) and asks for a new one.
function readTokenRefused(message) {
  store.del(READ_TOKEN_KEY);
  app.readToken = null;
  drawReadTokenCard();
  showReadTokenError(message);
}

// Shows a refusal on the read-token card (issue #558: never cut at « ci-dessus », showRefusal).
const showReadTokenError = (message) => showRefusal($('read-token-error'), message);

// Checks a pasted read token with GitHub: it is a fine-grained one, belongs to the owner, reads the project, and cannot
// write (issue #558: nor launch automated tasks, change settings, or add an SSH key to the account).
async function checkReadToken(value) {
  const project = app.current; // the project the token is checked on, even if the owner opens another one meanwhile
  if (value === app.token) return readTokenProblem({ same: true });
  if (!fineGrained(value)) return readTokenProblem({ classic: true }); // before sending it anywhere
  const probe = (path, init = {}) => fetch(API + path, { ...init, cache: 'no-store', headers: { authorization: `Bearer ${value}`, accept: 'application/vnd.github+json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers } });
  // A 403's message is read too: a secondary rate limit may say so only there.
  const down = async (r) => githubBusy(r.status, r.headers, r.status === 403 ? (await r.clone().json().catch(() => ({})))?.message : '');
  const user = await probe('/user');
  if (await down(user)) throw new Error('github');
  const owner = project.repo.owner?.login || project.repo.full_name.split('/')[0];
  if (user.status === 401) return readTokenProblem({ status: 401, owner });
  if (!user.ok) throw new Error('github');
  if (hasScopes(user.headers)) return readTokenProblem({ classic: true }); // only a classic token has scopes
  const { login } = await user.json();
  const repo = project.repo.full_name;
  // The commit-status probe needs a commit: the project's last one, read with this token (a read it may do). The other
  // probes do not wait for it. Without one to read (mostly a token that cannot see the project, 404), any 40-hex id
  // does: GitHub refuses the token or the empty body first.
  const head = probe(`/repos/${repo}/commits/HEAD`, { headers: { accept: 'application/vnd.github.sha' } });
  const sha = head.then(async (r) => {
    if (await down(r)) throw new Error('github');
    const text = r.ok ? (await r.text()).trim() : '';
    return /^[0-9a-f]{40}$/.test(text) ? text : NO_SHA;
  });
  const [file, ...probes] = await Promise.all([probe(`/repos/${repo}/contents/factory.config.json`),
    ...WRITE_PROBES.map(async ([method, path]) => probe(probeUrl(repo, path, path.includes('{sha}') ? await sha : ''), { method, body: '{}' }))]);
  if ((await Promise.all([file, ...probes].map(down))).some(Boolean)) throw new Error('github');
  const rights = WRITE_PROBES.filter((w, i) => probeSaysWritable(probes[i].status)).map(([, path]) => PROBE_RIGHTS[path]);
  if (rights.length) console.warn('factory: read token may write', WRITE_PROBES.map(([m, path], i) => `${m} ${path} ${probes[i].status}`));
  return readTokenProblem({ status: user.status, login, owner, readable: file.ok, writable: rights.length ? rights : false });
}

$('read-token-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const value = $('read-token').value.trim();
  if (!value || !app.current) return;
  const session = app.token;
  const btn = $('read-token-save');
  const field = $('read-token');
  const fail = (message) => { showReadTokenError(message); field.setAttribute('aria-invalid', 'true'); field.focus(); };
  btn.disabled = true;
  btn.textContent = 'Vérification…';
  $('read-token-form').setAttribute('aria-busy', 'true');
  $('read-token-error').textContent = '';
  field.removeAttribute('aria-invalid');
  try {
    const problem = await checkReadToken(value);
    if (app.token !== session) return; // signed out meanwhile (review #813): the read token is not kept
    if (problem) return fail(problem);
    app.readToken = value;
    store.set(READ_TOKEN_KEY, value);
    $('read-token').value = '';
    await openChat();
    $('chat-input').focus();
  } catch {
    fail('GitHub ne répond pas, réessayez dans un instant.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Valider le jeton';
    $('read-token-form').removeAttribute('aria-busy');
  }
});

async function openChat() {
  if (!app.current) return;
  if (chat.repo !== app.current.repo.full_name) return resetChat();
  call('readChatKey'); // its end draws the tab again (chatKeyChanged)
  if (drawReadTokenCard()) return;
  pickDefaultConversation(); // the list fetched in the background, if any
  drawChat();
  await refreshChat();
}

// The open live conversation, read again from the `factory-chat` branch.
async function loadLiveConversation() {
  const repo = chat.repo;
  const id = chat.open;
  if (id && id !== 'new' && !slowKey(id) && !chat.live) {
    const conv = await branchJson(chat.repo, `chats/${id}.json`, chat.etags);
    // An answer that could not be saved stays on screen (issue #395): the stored version does not have it.
    if (chat.repo === repo && chat.open === id && !chat.live && !(chat.conv?.unsaved && chat.conv.id === id)) chat.conv = conv;
    const entry = chat.list?.find((c) => c.key === id); // emptied when the owner opens another project meanwhile
    if (chat.repo === repo && chat.open === id && conv && entry && threadShown()) markServerSeen(id, entry.updated);
  }
}

// Once per project, when its conversations first arrive (issue #477): open the most recent one still open,
// else a new one. A draft already started keeps the new conversation.
// Only while the tab is shown: a background check from another tab must not choose (nor poll) a conversation.
function pickDefaultConversation() {
  if (chat.open != null || !chat.list || shown().tab !== 'chat') return;
  const drafting = chat.live || chat.sending || chat.pending || chat.files.length || $('chat-input').value.trim() || chat.unsent.shown('new').length;
  chat.open = drafting ? 'new' : defaultConversation(chat.list, liveChat());
  if (chat.open === 'new') return;
  $('chat').classList.add('viewing');
  // Its answers are already there, not new ones: nothing to read out.
  announced = { id: chat.open, count: Infinity };
  drawChat(); // its title and « Chargement… » at once, never the new conversation meanwhile
}

async function refreshChat() {
  if (chat.busy) return;
  chat.busy = true;
  const repo = chat.repo;
  const clicks = chat.clicks;
  try {
    // Both paths in one list (issue #642): the live chat's index, and the slow conversations (about a hundred in three weeks).
    const [index, issues] = await Promise.all([liveChat() ? branchJson(repo, 'index.json', chat.etags) : null,
      chatGet(`/repos/${repo}/issues?labels=${encodeURIComponent(CHAT_LABEL)}&state=all&sort=updated&direction=desc&per_page=100`)]); // one page: the 100 most recently active conversations are listed; older ones stay on GitHub
    if (chat.repo !== repo) return;
    chat.list = chatList(index, issues);
    chat.error = false;
    pickDefaultConversation();
    if (!slowKey(chat.open)) await loadLiveConversation();
    else {
      const n = chat.open, mark = chat.seen[n]; // #895: a mark written during these reads (the owner's choice on a card) is fresher
      const issue = await chatGet(`/repos/${repo}/issues/${n}`);
      const comments = await allComments(repo, n);
      if (chat.repo !== repo || chat.open !== n) return;
      chat.issue = issue;
      chat.comments = comments;
      // The pending message shows until GitHub lists it.
      if (chat.pending && chatMessages(issue, comments).some((m) => m.who === 'me' && m.text === chat.pending.text && (m.images?.length || 0) === chat.pending.previews.length)) chat.pending = null;
      // Seen only when the answer is on screen: fetched in the background, it stays new. The owner's own
      // message, listed after they left, is never news.
      if ((threadShown() || chatMessages(issue, comments).at(-1)?.who === 'me') && chat.seen[n] === mark) markSeen(issue);
    }
    drawChat();
  } catch (err) {
    if (!app.token) return; // the token was refused: the login page is shown, nothing to retry (issue #592)
    if (!chat.list) { chat.error = true; if (shown().tab === 'chat') drawChatList(); }
    else if (shown().tab === 'chat') toast('GitHub ne répond pas. Nouvel essai dans quelques secondes.');
  } finally {
    chat.busy = false;
    // The project or the conversation changed meanwhile (the owner clicked another one): fetch it now.
    scheduleChat(chat.repo !== repo || chat.clicks !== clicks ? 0 : undefined);
    // In both modes (the instant one returns early above), issue #535.
    if (chat.repo === repo) finishWhenDone();
    if (chat.repo === repo) recordCreated().catch(() => {});
  }
}

// Review #556: a request created here whose choice could not be written in its conversation is written at a later
// refresh. A card decided meanwhile (another device), or gone, only drops the mark: the request exists either way.
async function recordCreated() {
  const marks = chat.created, repo = chat.repo, later = chat.later;
  const todo = marks.pending().filter(([key]) => !chat.deciding.has(key) && !decidingAnywhere.has(flightKey(repo, key)));
  if (!todo.length || chat.recording) return;
  chat.recording = true;
  let recorded = false;
  try {
    for (const [key, { url, reopened }] of todo) {
      const cut = key.lastIndexOf(':');
      const open = key.slice(0, cut), id = key.slice(cut + 1);
      const slow = /^\d+$/.test(open); // an issue's number; a live conversation's id is never digits only
      try {
        let wrote = slow;
        if (!slow) {
          const path = `chats/${open}.json`;
          const { data } = await chatFile(repo, path);
          const card = (data?.messages || []).flatMap((m) => m.proposals || []).find((x) => x.id === id);
          if (card?.state === 'pending') {
            wrote = true;
            await writeChatFile(repo, path, (latest) => {
              if (!latest || !decideProposal(latest, id, 'created', url)) throw new Error('not recorded');
              return latest;
            }, `chore(factory): chat ${open}`);
          }
        } else {
          await api(`/repos/${repo}/issues/${open}/comments`, { method: 'POST', body: JSON.stringify({ body: decisionComment(id, 'created', url) }) });
          ownComment(repo, open); // even when the owner left the project meanwhile (review #665)
        }
        marks.delete(key);
        // Recorded now: the conversation is put away once its agent is done, as after a click (finishWhenDone).
        if (wrote && !reopened) { later.set(slow ? Number(open) : open, FINISHED_SAID); recorded = true; }
      } catch (e) {
        // Gone, or locked: it will never pass. The request exists either way, so the mark is kept: the card stays
        // « Créée » and is never offered again, it is only no longer retried (review #556, round 3).
        if (e?.status === 404 || e?.status === 410 || (e?.status === 403 && /locked/i.test(e.githubMessage || ''))) marks.keep(key);
        /* otherwise tried again at the next refresh */
      }
    }
  } finally {
    chat.recording = false;
  }
  if (recorded && chat.repo === repo) await finishWhenDone();
}

// Every 4 s while a slow answer is awaited; otherwise every 30 s with a chat server (only picks up other devices'
// messages), else every 15 s on « Agent », 30 s from the other tabs.
function scheduleChat(delay) {
  clearTimeout(chat.timer);
  if (!app.current || !chat.repo) return;
  const away = chatAway();
  if (delay == null) {
    const waiting = (chat.pending && !chat.live) || (slowKey(chat.open) && chat.issue && chatStatus(chat.issue, chatMessages(chat.issue, chat.comments)) === 'thinking')
      || (chat.list || []).some((c) => c.state === 'open' && c.labels?.some((l) => l.name === 'factory:running'));
    delay = waiting ? 4000 : liveChat() || away ? 30_000 : 15_000;
  }
  chat.timer = setTimeout(refreshChat, delay);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (app.current && chat.repo) refreshChat();
});

// The chat shows « and » glued to their word (quoteParts): during a copy that touches them, the glued spaces
// turn back into the message's own spaces, so the browser copies the exact text (plain and rich), then the
// screen gets them back. The page fills the clipboard itself: some Chromium versions turn a lone space of a
// copied <span> into &nbsp; in the rich copy.
document.addEventListener('copy', (e) => {
  const sel = getSelection();
  if (!sel || sel.isCollapsed) return;
  const glued = [...document.querySelectorAll('#chat-messages .glue')].filter((g) => sel.containsNode(g, true));
  if (!glued.length) return;
  // insertData then deleteData, not a new `data`: a selection ending inside the glue keeps its place.
  const swap = (g, v) => { const t = g.firstChild; const n = t.length; t.insertData(0, v); t.deleteData(v.length, n); };
  for (const g of glued) swap(g, g.dataset.v);
  setTimeout(() => { for (const g of glued) swap(g, '\u00A0'.repeat(g.dataset.v.length)); });
  if (!e.clipboardData) return;
  const box = document.createElement('div');
  for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
  for (const g of box.querySelectorAll('.glue')) g.replaceWith(g.textContent);
  e.clipboardData.setData('text/plain', sel.toString());
  e.clipboardData.setData('text/html', box.innerHTML);
  e.preventDefault();
});

const timeOf = (iso) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
};

const quoted = (text, edges) => quoteParts(text, edges).map((q) => (q.t === 'text' ? q.v
  : el('span', { class: 'glue', 'data-v': q.v }, '\u00A0'.repeat(q.v.length))));
// A bold, italic, link or code part next to a text part may hold the word its guillemet belongs to.
const holdsWord = (p) => p != null && p.t !== 'text' && p.t !== 'br';

function inlineNodes(parts) {
  return parts.flatMap((p, i) => {
    if (p.t === 'text') return quoted(p.v, { before: holdsWord(parts[i - 1]), after: holdsWord(parts[i + 1]) });
    if (p.t === 'br') return el('br');
    if (p.t === 'code') return el('code', {}, p.v);
    if (p.t === 'b') return el('strong', {}, inlineNodes(p.c));
    if (p.t === 'i') return el('em', {}, inlineNodes(p.c));
    if (p.t === 'a') return el('a', { href: p.href, target: '_blank', rel: 'noopener' }, inlineNodes(p.c));
    return null;
  });
}

const TONE_NAMES = { warn: 'Attention', ok: 'Réussite', todo: 'À faire' };

function richText(text) {
  return markdown(text).map((b) => {
    if (b.type === 'p') return el('p', {}, inlineNodes(b.inline));
    if (b.type === 'quote') return el('blockquote', {}, inlineNodes(b.inline));
    if (b.type === 'callout') return el('p', { class: `callout ${b.tone}` }, el('span', { class: 'visually-hidden' }, `${TONE_NAMES[b.tone]} : `), inlineNodes(b.inline));
    if (b.type === 'pre') return el('div', { class: 'code' }, el('pre', {}, b.v), copyButton('Copier', 'copy-code', () => b.v));
    return el(b.type, {}, b.items.map((it) => el('li', {}, inlineNodes(it))));
  });
}

// Images live on the attachments branch; a private repository serves them only with the token, so each is
// fetched once and shown from a local copy.
function chatImage(path) {
  const img = el('img', { alt: 'Image envoyée', loading: 'lazy' });
  const link = el('a', { class: 'shot', target: '_blank', rel: 'noopener', 'aria-label': 'Agrandir l\'image', onclick: (e) => {
    if (!img.src || e.metaKey || e.ctrlKey || e.shiftKey) return; // a new tab when asked for
    e.preventDefault();
    openLightbox(img.src);
  } }, img);
  const show = (url) => { img.src = url; link.href = url; };
  if (path.startsWith('blob:')) { show(path); return link; }
  if (!chat.images.has(path)) {
    chat.images.set(path, fetch(`${API}/repos/${chat.repo}/contents/${path}?ref=${ATTACHMENTS_BRANCH}`, {
      headers: { authorization: `Bearer ${app.token}`, accept: 'application/vnd.github.raw' },
    }).then((r) => {
      if (r.status === 401) sessionExpired(); // issue #592
      return r.ok ? r.blob() : Promise.reject(new Error(r.status));
    }).then((b) => URL.createObjectURL(b))
      .catch(() => { chat.images.delete(path); return null; }));
  }
  chat.images.get(path).then((url) => { if (url) show(url); else link.classList.add('broken'); });
  return link;
}

function openLightbox(src) {
  $('lightbox-img').src = src;
  $('lightbox').showModal();
}

// `foot`: the nodes that replace the time line (an unsent message's mention and buttons, issue #580).
function bubble(m, foot = null) {
  const pics = (m.images || []).map(chatImage);
  const text = !m.text ? [] : m.who === 'agent' ? richText(m.text) : [el('p', {}, m.text.split('\n').flatMap((l, i) => (i ? [el('br'), ...quoted(l)] : quoted(l))))];
  return el('li', { class: `msg ${m.who}` },
    pics.length ? el('div', { class: 'shots' }, pics) : null,
    text.length ? el('div', { class: 'bubble' }, text) : null,
    ...(m.issues || []).map((i) => el('a', { class: 'issue-chip', href: safeGithubUrl(i.url), target: '_blank', rel: 'noopener' },
      el('strong', {}, i.kind === 'bug' ? 'Bug créé' : 'Fonctionnalité créée'), ` · ${i.title}`, el('span', { 'aria-hidden': 'true' }, ' ↗'))),
    ...(m.proposals || []).map(proposalCard),
    ...(foot || [el('div', { class: 'msg-foot' },
      // The earlier exchange a fallback carries has no time (issue #642).
      m.earlier ? null : el('span', { class: 'meta' }, m.who === 'agent' ? 'Agent · ' : '', m.at ? timeOf(m.at) : 'envoi…'),
      m.who === 'agent' && m.text ? copyButton('Copier la réponse', 'copy-answer', () => m.text) : null)]));
}

// A message that could not be sent (issue #580): it keeps its place at the bottom of its conversation, with the
// mention in failure red, its reason, « Renvoyer » (greyed while an answer is on its way) and « Modifier ».
// Each button names its message for screen readers: « Renvoyer « début du texte » », or its images without text.
// The buttons read the conversation's key when clicked: a new conversation gets its own key once created (issue #580).
function unsentBubble(m) {
  const n = m.files.length;
  const what = m.text.trim() ? `« ${titleFrom(m.text)} »` : n > 1 ? `les ${n} images` : 'l\'image';
  const li = bubble({ who: 'me', text: m.text, images: m.files.map((f) => f.url), at: null }, [
    el('p', { class: 'unsent-note' }, el('strong', {}, `${UNSENT_TITLE[m.kind]}.`), ` ${m.reason}`),
    el('div', { class: 'unsent-actions' },
      el('button', { type: 'button', class: 'secondary small-btn resend', 'aria-label': `Renvoyer ${what}`, disabled: answering(), onclick: () => resend(unsentKey(chat.open), m.id) }, 'Renvoyer'),
      el('button', { type: 'button', class: 'secondary small-btn edit', 'aria-label': `Modifier ${what}`, onclick: () => editUnsent(unsentKey(chat.open), m.id) }, 'Modifier')),
  ]);
  li.classList.add('unsent');
  li.dataset.unsent = String(m.id);
  return li;
}
const unsentBubbles = () => chat.unsent.shown(unsentKey(chat.open)).map(unsentBubble);

// A failed send keeps the message in its conversation, says it to screen readers, and never refills the composer.
// Out of sight (another tab, the list on a phone, another conversation) one toast says where it waits.
function keepUnsent(key, message, again, failure) {
  if (again) chat.unsent.fail(key, again.id, failure);
  else chat.unsent.add(key, message, failure);
  sayInChat(`${UNSENT_TITLE[failure.kind]}. ${failure.reason}`);
  drawChat();
  if (!threadShown() || unsentKey(chat.open) !== key) return toast(UNSENT_AWAY);
  const list = $('chat-messages');
  list.scrollTop = list.scrollHeight; // seen even when the owner was reading higher up
}

// « Renvoyer »: the message leaves again as it was, with its images; never while an answer is on its way.
// The redraw removes the button: the keyboard goes to the composer, or back to the same « Renvoyer » if it fails again.
// On a touch screen the composer would open the on-screen keyboard: the focus goes to the conversation instead.
async function resend(key, id) {
  if (answering()) return;
  const repo = chat.repo;
  const m = chat.unsent.get(key, id);
  if (!m) return;
  const input = $('chat-input');
  const landing = matchMedia('(pointer: fine)').matches ? input : $('chat-messages');
  const sent = sendChat(m.text, true, m);
  if (document.activeElement === document.body) landing.focus();
  await sent;
  if (chat.repo !== repo) return; // the owner opened another project meanwhile: nothing of this one is on screen
  const again = chat.unsent.get(unsentKey(chat.open), id);
  const button = again && $('chat-messages').querySelector(`.msg.unsent[data-unsent="${id}"] button.resend`);
  if (button && document.activeElement === landing && !input.value) button.focus();
}

// « Modifier »: the message leaves the conversation for the composer, after what the owner already started there.
function editUnsent(key, id) {
  const m = chat.unsent.remove(key, id);
  if (!m) return;
  const input = $('chat-input');
  const { text, files, dropped } = mergeDraft({ text: input.value, files: chat.files }, m);
  input.value = text;
  chat.files = files;
  drawPendingImages();
  autosize();
  if (dropped > 0) toast(`${MAX_IMAGES} images au plus par message.`);
  drawChat();
  input.focus();
  input.setSelectionRange(text.length, text.length);
}

// « Je démarre… 0:03 · d'habitude, quelques secondes », the time ticking every second (issues #460, #642). The step is
// said once to screen readers (announceStep); the ticking time never is.
function thinkingMeta(label, since, usual) {
  const at = Date.parse(since || '') || Date.now();
  announceStep(label);
  return el('span', { class: 'meta thinking-meta' }, label, ' ',
    el('span', { class: 'num', 'data-since': String(at) }, elapsed(Date.now() - at)),
    el('span', { class: 'usual' }, ` · ${usual}`));
}
// The last step said: a redraw with the same step says nothing; the end of the wait forgets it.
let stepSaid = null;
function announceStep(text) {
  if (!text || text === stepSaid) return;
  stepSaid = text;
  sayInChat(text);
}
setInterval(() => {
  for (const n of document.querySelectorAll('[data-since]')) n.textContent = elapsed(Date.now() - Number(n.dataset.since));
}, 1000);


// ---- Requests the agent proposes (issue #492) ----------------------------------------------------
// Nothing is created until the owner clicks « Créer cette demande » on the card under the answer.
const cardKey = (p) => `${chat.open}:${p.id}`;
// A card being decided, by project: it outlives a project switch (resetChat), so coming back during the creation
// never offers a second one, and recordCreated never writes a choice decide is still writing (review #556).
const decidingAnywhere = new Set();
const flightKey = (repo, key) => `${repo}\n${key}`;

function proposalCard(p) {
  const key = cardKey(p);
  const s = { ...p, ...chat.decided.get(key) };
  const busy = chat.deciding.has(key) || decidingAnywhere.has(flightKey(chat.repo, key));
  const kind = s.kind === 'bug' ? 'Bug' : 'Fonctionnalité';
  const outcome = s.state === 'created'
    ? el('p', { class: 'proposal-done created' }, el('span', { class: 'proposal-check', 'aria-hidden': 'true' }, '✓'), el('strong', {}, 'Créée'),
      el('a', { href: safeGithubUrl(s.url), target: '_blank', rel: 'noopener' }, 'Voir la demande', el('span', { 'aria-hidden': 'true' }, ' ↗')))
    : s.state === 'ignored' ? el('p', { class: 'proposal-done' }, el('span', { 'aria-hidden': 'true' }, '✕'), 'Ignorée')
      : el('div', { class: 'proposal-actions' },
        el('button', { type: 'button', class: 'proposal-create', disabled: busy, 'aria-busy': busy ? 'true' : false, onclick: () => decide(p, 'created') }, busy ? 'Création…' : 'Créer cette demande'),
        el('button', { type: 'button', class: 'ghost', disabled: busy, onclick: () => decide(p, 'ignored') }, 'Ignorer'));
  return el('div', { class: `proposal${s.state === 'pending' ? '' : ' decided'}`, role: 'group', 'aria-label': `${kind} proposée : ${s.title}` },
    el('p', { class: 'proposal-kind' }, kind),
    el('p', { class: 'proposal-title' }, s.title),
    s.body ? el('details', {}, el('summary', {}, 'Lire le texte'), el('div', { class: 'proposal-body' }, richText(s.body))) : null,
    s.state === 'pending' && chat.refused.has(key) ? el('p', { class: 'proposal-error', role: 'alert' }, chat.refused.get(key) === 'ignored' ? 'Ce choix n\'a pas pu être enregistré. Réessayez dans un instant.' : 'La demande n\'a pas pu être créée. Réessayez dans un instant.') : null,
    outcome);
}

// The owner's choice on a card. A request is created once: the button is off while it is made, and in instant mode
// the stored conversation is read again first (another device may have decided already).
async function decide(p, state) {
  const key = cardKey(p);
  if (chat.deciding.has(key) || chat.decided.has(key) || decidingAnywhere.has(flightKey(chat.repo, key))) return;
  // Made from another tab of this browser and not recorded yet.
  if (chat.created.entries().some(([k]) => k === key)) return;
  const repo = chat.repo, open = chat.open, server = !slowKey(open); // a live conversation's cards live on its branch
  // Hunt #865: the other followed projects, never named in a request opened in the factory (read before any wait).
  const others = repo === FACTORY_REPO ? app.projects.map((x) => x.repo.full_name).filter((f) => f !== FACTORY_REPO) : [];
  // Only leaving the project ends what this click may show (resetChat makes new maps); sending a message does not.
  // The marks too: a request made here is remembered for this project, whatever is on screen when it is made.
  const decided = chat.decided, deciding = chat.deciding, refused = chat.refused, later = chat.later, marks = chat.created;
  // Ended already: a request made from a waiting card does not end it again, even reopened meanwhile (issue #944).
  const ending = state === 'created' && (answering() || !closedHere(open));
  const gone = () => chat.decided !== decided;
  const here = () => !gone() && chat.open === open;
  deciding.add(key);
  decidingAnywhere.add(flightKey(repo, key));
  refused.delete(key);
  drawChat();
  let url, finish = false, earlier = false;
  try {
    const path = `chats/${open}.json`;
    // An answer that could not be saved lives only on screen: its cards are decided there. Every other card is read
    // again from the stored conversation first (another device may have decided it already).
    let unsaved = null;
    if (server) {
      const { data } = await chatFile(repo, path);
      const stored = (data?.messages || []).flatMap((m) => m.proposals || []).find((x) => x.id === p.id);
      if (!stored) {
        if (chat.conv?.id === open && chat.conv.unsaved) unsaved = chat.conv;
        else throw new Error('card not found');
      } else if (stored.state !== 'pending') {
        if (here() && !chat.conv?.unsaved) chat.conv = data;
        else decided.set(key, { state: stored.state, ...(stored.url ? { url: stored.url } : {}) });
        return;
      }
    }
    if (state === 'created') url = (await api(`/repos/${repo}/issues`, { method: 'POST', body: JSON.stringify(issueRequest(p, others)) })).html_url;
    decided.set(key, { state, ...(url ? { url } : {}) });
    // Until the choice is in the conversation, this device remembers the request and its link (review #556).
    if (url && !unsaved) marks.set(key, url);
    try {
      if (unsaved) decideProposal(unsaved, p.id, state, url);
      else if (server) {
        const conv = await writeChatFile(repo, path, (latest) => {
          // Never written from another conversation, nor when the card is gone or was decided meanwhile.
          if (!latest || !decideProposal(latest, p.id, state, url)) throw new Error('not recorded');
          return latest;
        }, `chore(factory): chat ${open}`);
        if (here() && !chat.conv?.unsaved) chat.conv = conv;
      } else {
        await api(`/repos/${repo}/issues/${open}/comments`, { method: 'POST', body: JSON.stringify({ body: decisionComment(p.id, state, url) }) });
        // The choice is one more comment on the conversation, even when the owner left the project meanwhile.
        ownComment(repo, open);
      }
      marks.delete(key);
      // Never while an answer is on its way (it may bring new cards): the end then waits for it. While another card of
      // it is being decided, the last of them ends it. Never an answer that could not be saved: it stays open.
      if (!unsaved && here()) {
        // An answer still on its way: the end waits for it (finishWhenDone, issue #521).
        if (answering()) { if (ending) later.set(open, FINISHED_SAID); }
        else {
          // The turn is over: this click decides now, and a mark left from the turn is used up here.
          earlier = Boolean(later.get(open));
          later.delete(open);
          // Issue #655: only a request created (now, or during the turn) ends the conversation; « Ignorer » alone never
          // does, even in a conversation reopened after an earlier request.
          const ends = ending || earlier;
          const others = [...deciding].some((k) => k !== key && k.startsWith(`${open}:`));
          // Another card of it is still being decided: the last of them ends the conversation (decide or finishWhenDone),
          // unless its last answer could not be saved (review #655).
          if (ends && others && !chat.conv?.unsaved) later.set(open, FINISHED_SAID);
          finish = ends && !others && !chat.conv?.unsaved && !closedHere(open) && finishesConversation(conversationCards(open, decided));
        }
      } else if (!unsaved && !gone()) {
        // The owner went to another conversation meanwhile: it is put away from there, once its agent is done (#535).
        if (ending) later.set(open, FINISHED_SAID);
      }
    } catch {
      if (!gone()) toast(state === 'created' ? 'Demande créée, mais ce choix n\'a pas pu être enregistré dans la conversation.' : 'Ce choix n\'a pas pu être enregistré dans la conversation.');
    }
  } catch {
    refused.set(key, state); // said on the card itself, next to the button to try again
  } finally {
    deciding.delete(key);
    decidingAnywhere.delete(flightKey(repo, key));
    // Back on this project during the click: the screen's maps are new ones, they learn the request here.
    if (gone() && url && chat.repo === repo) chat.decided.set(key, { state: 'created', url });
    if (!gone() || chat.repo === repo) drawChat();
    if (url) call('renderBoard').catch(() => {});
  }
  if (finish) await closeConversation({ by: 'created', said: FINISHED_SAID });
  else if (!gone()) finishWhenDone();
}

const FINISHED_SAID = 'Demande créée, conversation rangée dans «\u00a0Terminées\u00a0»';

// Already in « Terminées », as the screen has it: a request made from one of its waiting cards does not end it again.
const closedHere = (id) => (slowKey(id) ? chat.issue?.number === id && chat.issue.state === 'closed' : chat.list?.find((c) => c.key === id)?.state === 'closed');

// Issue #521: a request created while the agent was still on its turn ends the conversation once that turn is over
// (issue #655: even when the answer brought new cards, which keep their buttons). A card only ignored meanwhile ends
// nothing. Issue #535: checked for every conversation waiting for it, the open one or not, at each refresh.
async function finishWhenDone() {
  const later = chat.later;
  if (chat.finishing === later || !later.ids().length) return;
  chat.finishing = later;
  try {
    for (const id of later.ids()) {
      if (chat.later !== later) return;
      if ([...chat.deciding].some((k) => k.startsWith(`${id}:`))) continue;
      const seen = id === chat.open ? openThread(id) : await otherThread(id);
      // Still on its turn, not loaded yet, no answer after a long wait, or GitHub did not answer: the next refresh checks again.
      if (!seen || chat.later !== later || !later.has(id)) continue;
      const created = Boolean(later.get(id));
      later.delete(id);
      // Only a request created ends it, never on top of an answer that could not be saved (review #655).
      if (!created || seen.closed || seen.unsaved || !finishesConversation(seen.cards)) continue;
      // Away from it, the message names the conversation: the one on screen is not the one put away.
      const title = id === chat.open ? null : chat.list?.find((c) => c.key === id)?.title;
      await closeConversation({ id, by: 'created', said: title ? `Demande créée, « ${title} » rangée dans «\u00a0Terminées\u00a0»` : FINISHED_SAID });
    }
  } finally {
    if (chat.finishing === later) chat.finishing = null;
  }
}

// The instant-mode conversations whose answer is on its way (« owner/repo:id »), whatever project is on screen, and the
// first messages on their way by project ({ run, title }: listed, answering, once the owner left and came back, #858).
const streaming = new Set();
const flights = new Map();

// The open conversation as the screen has it, or null while its agent is on it.
function openThread(id) {
  const slow = slowKey(id);
  if (answering() || streaming.has(`${chat.repo}:${id}`) || (slow ? chat.issue?.number !== id : chat.conv?.id !== id)) return null;
  if (slow && chatStatus(chat.issue, chatMessages(chat.issue, chat.comments)) === 'late') return null;
  const closed = slow ? chat.issue.state === 'closed' : chat.list?.find((c) => c.key === id)?.state === 'closed';
  return { closed, unsaved: Boolean(!slow && chat.conv.unsaved), cards: conversationCards(id, chat.decided) };
}

// Another conversation, read again from GitHub, or null while its agent is on it (or when it cannot be read).
async function otherThread(id) {
  const repo = chat.repo;
  const gone = { closed: true, cards: [] };
  try {
    if (!slowKey(id)) {
      if (chat.live || chat.sending || !chat.list || streaming.has(`${repo}:${id}`)) return null;
      const entry = chat.list?.find((c) => c.key === id); // emptied when the owner opens another project meanwhile
      if (!entry || entry.state === 'closed') return gone;
      const conv = await branchJson(chat.repo, `chats/${id}.json`, chat.etags);
      return chat.repo === repo && conv ? { closed: false, cards: threadCards(id, serverMessages(conv), chat.decided) } : null;
    }
    const issue = await chatGet(`/repos/${repo}/issues/${id}`);
    if (issue.state === 'closed') return gone;
    const comments = await allComments(repo, id);
    const messages = chatMessages(issue, comments);
    if (chat.repo !== repo || chatStatus(issue, messages) !== 'idle') return null;
    return { closed: false, cards: threadCards(id, messages, chat.decided) };
  } catch (e) {
    return e?.status === 404 ? gone : null;
  }
}

// The owner is waiting for an answer in the open conversation.
const answering = () => Boolean(chat.live || chat.sending || chat.pending)
  || (slowKey(chat.open) && Boolean(chat.issue) && chatStatus(chat.issue, chatMessages(chat.issue, chat.comments)) === 'thinking');

// Every card of the open conversation, with the choices made on this screen (issue #516).
function conversationCards(open, decided) {
  const messages = !slowKey(open) ? serverMessages(chat.conv?.id === open ? chat.conv : null)
    : chat.issue?.number === open ? chatMessages(chat.issue, chat.comments) : [];
  return threadCards(open, messages, decided);
}

// The cards of a conversation's messages, with the choices made on this screen.
const threadCards = (id, messages, decided) => messages.flatMap((m) => m.proposals || []).map((p) => ({ ...p, ...decided.get(`${id}:${p.id}`) }));

// The answer being written by the chat server, updated in place as it streams.
function liveBubble() {
  const live = chat.live;
  return el('li', { class: 'msg agent', id: 'live-bubble' },
    live.text
      ? el('div', { class: 'bubble' }, richText(live.text))
      : typingDots(live.status),
    thinkingMeta(live.status, live.since, USUAL.live));
}

function drawLive() {
  const node = $('live-bubble');
  if (!node || !chat.live) return drawChat();
  const list = $('chat-messages');
  const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  node.replaceWith(liveBubble());
  if (stick) list.scrollTop = list.scrollHeight;
}

// « Nouvelle conversation » carries « Non envoyé » too while a first message waits there, unsent (issue #580).
function drawNewEntry() {
  const waiting = chat.unsent.shown('new').length > 0;
  $('chat-new').replaceChildren('Nouvelle conversation', ...(waiting ? [el('span', { class: 'visually-hidden' }, ', '), el('span', { class: 'conv-unsent' }, 'Non envoyé')] : []));
}

function drawChatList() {
  drawNewEntry();
  const items = $('chat-items');
  if (!chat.list && chat.error) return items.replaceChildren(el('li', {}, el('div', { class: 'chat-error', role: 'alert' }, el('strong', {}, 'Impossible de charger les discussions'), el('span', { class: 'muted' }, 'Vérifiez votre connexion.'), el('button', { type: 'button', class: 'secondary', onclick: () => { chat.error = false; drawChatList(); refreshChat(); } }, 'Réessayer'))));
  if (!chat.list) return items.replaceChildren(el('li', { class: 'sk-chat' }, el('span', { class: 'visually-hidden' }, 'Chargement…'), el('span', { class: 'sk-bar', style: 'width:70%' }), el('span', { class: 'sk-bar', style: 'width:50%' })));
  // A conversation on its way that the list does not hold yet (its first message): shown at the top, answering; sent
  // before the owner left this project and came back (issue #858), not clickable: its answer shows here once saved.
  const flight = flights.get(chat.repo), here = (chat.pending || chat.live) && !chat.list.some((c) => c.key === chat.open);
  const coming = here || (flight && flight.run !== chat.run)
    ? el('li', {}, el(here ? 'button' : 'div', here ? { type: 'button', class: 'conv current', 'aria-current': 'true', onclick: () => { $('chat').classList.add('viewing'); drawChat(); } } : { class: 'conv' },
      el('span', { class: 'conv-title' }, here ? chat.pending?.title || chat.live?.title || titleFrom(chat.pending?.text || 'Image envoyée') : flight.title),
      el('span', { class: 'conv-meta' }, el('span', { class: 'typing-dot', 'aria-hidden': 'true' }), 'L\'agent réfléchit')))
    : null;
  if (!chat.list.length) return items.replaceChildren(coming || el('li', { class: 'muted chat-empty' }, 'Aucune conversation pour l\'instant.'));
  const open = chat.list.filter((c) => c.state === 'open');
  const done = chat.list.filter((c) => c.state !== 'open');
  const row = (c) => {
    const key = c.key;
    // A slow conversation whose message just fell back is answering too, before its agent starts (issue #642).
    const thinking = !slowKey(key) ? (Boolean(chat.live || chat.pending?.fellBack) && chat.open === key) || streaming.has(`${chat.repo}:${key}`)
      : c.state === 'open' && (c.labels.some((l) => l.name === 'factory:running') || (chat.open === key && chat.issue?.number === key && liveChat() && chatStatus(chat.issue, chatMessages(chat.issue, chat.comments)) === 'thinking'));
    const fresh = isUnread(c, chat.seen) && !(chat.open === key && threadShown());
    const unsent = chat.unsent.shown(key).length > 0;
    return el('li', {},
      el('button', { type: 'button', class: `conv${chat.open === key ? ' current' : ''}${fresh ? ' fresh' : ''}`, 'aria-current': chat.open === key ? 'true' : false, onclick: () => selectConversation(key) },
        el('span', { class: 'conv-title' }, c.title),
        el('span', { class: 'conv-meta' }, thinking ? el('span', { class: 'typing-dot', 'aria-hidden': 'true' }) : null,
          thinking ? 'L\'agent réfléchit' : fresh ? 'Nouvelle réponse' : timeOf(c.updated),
          unsent ? el('span', { class: 'conv-unsent' }, 'Non envoyé') : null)));
  };
  items.replaceChildren(...(coming ? [coming] : []), ...open.map(row), ...(done.length ? [el('li', { class: 'chat-sep' }, 'Terminées')] : []), ...done.map(row));
  const n = unreadCount(chat.list, chat.seen);
  // Away from the thread, a screen reader hears that an answer came in (the badge itself is silent).
  if (chat.badge != null && n > chat.badge && !threadShown()) {
    const say = $('chat-badge-announce');
    say.textContent = '';
    requestAnimationFrame(() => { say.textContent = 'Nouvelle réponse de l\'agent.'; });
  }
  chat.badge = n;
  paintBadge(n);
  call('setUnread', chat.repo, n); // the project list shows the same number, gone at the same time (issue #665)
}

function paintBadge(n) {
  $('chat-badge').hidden = !n;
  $('chat-badge').textContent = n ? String(n) : ''; // never « 0 », even hidden (a tab's text holds it)
  $('chat-badge-label').textContent = unreadLabel(n);
}

// Each redraw replaces every row: the keyboard stays on the « Renvoyer » / « Modifier » it was on (issue #580).
function drawChat() {
  const focused = document.activeElement?.closest?.('#chat-messages .msg.unsent button');
  const keep = focused && { id: focused.closest('.msg.unsent').dataset.unsent, which: focused.classList.contains('resend') ? 'resend' : 'edit' };
  drawThread();
  if (!keep || document.activeElement !== document.body) return;
  $('chat-messages').querySelector(`.msg.unsent[data-unsent="${keep.id}"] button.${keep.which}`)?.focus({ preventScroll: true });
}

function drawThread() {
  fitChat();
  drawChatList();
  const isNew = (chat.open === 'new' || chat.open == null) && !chat.live;
  const fell = chat.pending?.fellBack; // a message on its way by the slow path, its issue not created yet (issue #642)
  if (liveChat() && !slowKey(chat.open) && !fell) { drawServerChat(isNew); return endThread(); }
  $('chat-title').textContent = fell ? chat.pending.title : isNew ? 'Nouvelle conversation' : chat.issue?.title || chat.list?.find((c) => c.key === chat.open)?.title || '';
  $('chat-tools').hidden = isNew || !chat.issue;
  const list = $('chat-messages');
  const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const waiting = unsentBubbles();
  if (fell) {
    $('chat-tools').hidden = true;
    list.replaceChildren(...chat.pending.earlier.map((m) => bubble(m)), bubble({ who: 'me', text: chat.pending.text, images: chat.pending.previews, at: null }),
      fallbackNotice(), thinkingBubble(chat.pending.since, SLOW_STEP.sent));
  } else if (isNew && !chat.pending && !waiting.length) {
    list.replaceChildren(el('li', { class: 'chat-intro' },
      el('p', { class: 'intro-title' }, 'Parlez à l\'agent de votre appli'),
      examples()));
  } else if (isNew) {
    // A new conversation's first message, on its way or unsent: no intro over it.
    // Unsent messages stay above the waiting line: never read as the message being answered.
    const mine = chat.pending ? [bubble({ who: 'me', text: chat.pending.text, images: chat.pending.previews, at: null })] : [];
    list.replaceChildren(...mine, ...waiting, ...(chat.pending ? [thinkingBubble(chat.pending.since, SLOW_STEP.sent)] : []));
  } else if (chat.issue && chat.issue.number === chat.open) {
    const messages = chatMessages(chat.issue, chat.comments);
    if (chat.pending) messages.push({ who: 'me', text: chat.pending.text, images: chat.pending.previews, at: null });
    const status = chat.pending ? 'thinking' : chatStatus(chat.issue, messages);
    // A message gone by the slow path keeps its own start, and the line saying why, while its answer is awaited.
    const fellAt = !chat.pending && messages.at(-1)?.who === 'me' ? chat.fellBack.get(chat.issue.number) : null;
    const tail = status === 'thinking'
      ? [...(fellAt ? [fallbackNotice()] : []), thinkingBubble(chat.pending?.since || fellAt || waitingSince(messages) || messages.findLast((m) => m.who === 'me')?.at, chat.pending ? SLOW_STEP.sent : slowStep(chat.issue))]
      : status === 'closed' ? endedNotice()
        : status === 'late' ? el('li', { class: 'notice' }, 'Pas encore de réponse. Renvoyez votre message un peu plus tard.') : null;
    // The exchange a fallback carries comes first, read-only, never counted as an answer.
    list.replaceChildren(...contextMessages(chat.issue.body).map((m) => bubble(m)), ...messages.map((m) => bubble(m)), ...waiting, ...[tail || []].flat());
    announceAnswers(chat.issue.number, messages);
    // Nothing to end while a fallback's answer is awaited, as on the live path.
    drawCloseButton(liveChat() && status === 'thinking');
  } else {
    list.replaceChildren(el('li', { class: 'muted chat-empty' }, 'Chargement…'), ...waiting);
  }
  if (stick || chat.pending) list.scrollTop = list.querySelector('.chat-intro') ? 0 : list.scrollHeight;
  endThread();
}

// Issue #944: one button ends the open conversation or reopens it; never « Rouvrir » while a message just sent does it.
function drawCloseButton(hidden = false) {
  const closed = closedHere(chat.open);
  $('chat-close').textContent = closed ? 'Rouvrir' : 'Terminer';
  $('chat-close').hidden = hidden || (closed && answering());
}
// Why the open conversation, finished, ended.
function endedNotice() {
  const by = slowKey(chat.open) ? chat.issue.ended || endedBy(chat.issue, chat.comments) : chat.list?.find((c) => c.key === chat.open)?.ended;
  return el('li', { class: 'notice' }, endedSaid(by, conversationCards(chat.open, chat.decided)));
}

function endThread() {
  // The wait is over: the next one says its first step again.
  if (!$('chat-messages').querySelector('.thinking-meta')) stepSaid = null;
  replaceToast();
}

const fallbackNotice = () => el('li', { class: 'notice fallback' }, FALLBACK_SAID);

// The agent's « typing » bubble with the slow path's step and the time it has been waiting.
const thinkingBubble = (since, label) => el('li', { class: 'msg agent' }, typingDots(label), thinkingMeta(label, since, USUAL.slow));
// The dots are named by the step on screen: a new name at each step, never at each second (not a live region).
function typingDots(step) {
  return el('div', { class: 'bubble typing', role: 'img', 'aria-label': step || 'L\'agent réfléchit' }, el('span'), el('span'), el('span'));
}

// The list is redrawn on every poll: only a new answer of the agent is read out, not the whole conversation again.
let announced = { id: null, count: 0 };
function announceAnswers(id, messages) {
  const count = messages.filter((m) => m.who === 'agent').length;
  // A new conversation gets its number with its first answer: still the same conversation.
  const same = announced.id === id || announced.id == null || announced.id === 'new';
  if (same && count > announced.count) sayInChat('Nouvelle réponse de l\'agent.');
  announced = { id, count };
}

// Reads a sentence out to screen readers, through the conversation's live region.
function sayInChat(text) {
  const live = $('chat-announce');
  live.textContent = ''; // the same words again must still be read out
  requestAnimationFrame(() => { live.textContent = text; });
}

const examples = () => el('div', { class: 'examples' }, EXAMPLES.map((x) => el('button', { type: 'button', class: 'secondary example', onclick: () => { $('chat-input').value = x; autosize(); $('chat-input').focus(); } }, x)));

function drawServerChat(isNew) {
  const list = $('chat-messages');
  const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  const entry = chat.list?.find((c) => c.key === chat.open);
  $('chat-title').textContent = isNew ? 'Nouvelle conversation' : chat.conv?.title || entry?.title || (chat.live ? chat.live.title || 'Nouvelle conversation' : '');
  $('chat-tools').hidden = isNew || !chat.conv;
  drawCloseButton();
  const waiting = unsentBubbles();
  if (isNew && !waiting.length) {
    list.replaceChildren(el('li', { class: 'chat-intro' },
      el('p', { class: 'intro-title' }, 'Parlez à l\'agent de votre appli'),
      examples()));
  } else if (isNew) {
    list.replaceChildren(...waiting);
  } else if (chat.conv || chat.live) {
    const messages = serverMessages(chat.conv);
    // « envoi… » until the chat server takes the message, then its time like any message sent.
    if (chat.pending) messages.push({ who: 'me', text: chat.pending.text, images: chat.pending.previews, at: chat.pending.at || null });
    const tail = chat.live ? liveBubble()
      : entry?.state === 'closed' ? endedNotice() : null;
    list.replaceChildren(...messages.map((m) => bubble(m)), ...waiting, ...(tail ? [tail] : []));
    announceAnswers(chat.open, messages);
  } else {
    list.replaceChildren(el('li', { class: 'muted chat-empty' }, 'Chargement…'), ...waiting);
  }
  if (stick || chat.pending) list.scrollTop = list.querySelector('.chat-intro') ? 0 : list.scrollHeight;
}

function selectConversation(n) {
  if (chat.live && n !== chat.open) return toast('Attendez la fin de la réponse en cours.');
  chat.open = n;
  chat.clicks = (chat.clicks || 0) + 1; // a check already running fetches the old one: refreshChat checks again at once
  chat.pending = null;
  if (chat.issue?.number !== n) { chat.issue = null; chat.comments = []; }
  if (chat.conv?.id !== n) chat.conv = null;
  $('chat').classList.add('viewing');
  drawChat();
  const list = $('chat-messages');
  list.scrollTop = list.querySelector('.chat-intro') ? 0 : list.scrollHeight;
  if (n !== 'new') { clearTimeout(chat.timer); refreshChat(); }
  if (n === 'new' || matchMedia('(pointer: fine)').matches) $('chat-input').focus();
}

// The attachments branch holds images only (never merged); it is created on the first image.
async function ensureAttachmentsBranch(repo) {
  if (await api(`/repos/${repo}/branches/${ATTACHMENTS_BRANCH}`)) return;
  const tree = await api(`/repos/${repo}/git/trees`, { method: 'POST', body: JSON.stringify({ tree: [
    { path: 'README.md', mode: '100644', type: 'blob', content: "# Pièces jointes\n\nImages envoyées par le propriétaire (chat du tableau, issues, PR), pour que l'agent puisse les voir. Ne pas fusionner.\n" },
    { path: 'vercel.json', mode: '100644', type: 'blob', content: '{ "git": { "deploymentEnabled": false } }\n' },
  ] }) });
  const commit = await api(`/repos/${repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message: 'chore(factory): attachments branch', tree: tree.sha, parents: [] }) });
  await api(`/repos/${repo}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${ATTACHMENTS_BRANCH}`, sha: commit.sha }) }).catch((e) => {
    if (e.status !== 422) throw e; // 422: created meanwhile
  });
}

// Photos are scaled down to 1600 px and saved as JPEG: enough to read a screenshot, light to send.
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.88));
  const data = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(blob); });
  return data.split(',')[1];
}

async function uploadImages(repo, files) {
  if (!files.length) return [];
  await ensureAttachmentsBranch(repo);
  const paths = [];
  for (const f of files) {
    // Uploaded before a send that failed: « Renvoyer » does not upload it again (issue #580).
    if (f.path) { paths.push(f.path); continue; }
    const path = imagePath('image/jpeg');
    await api(`/repos/${repo}/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: `chore(factory): chat image ${path}`, content: await shrink(f.file), branch: ATTACHMENTS_BRANCH }) });
    chat.images.set(path, Promise.resolve(f.url)); // already on screen: no download
    f.path = path;
    paths.push(path);
  }
  return paths;
}

function addImages(files) {
  const images = [...files].filter((f) => f.type.startsWith('image/'));
  if (!images.length) return;
  const room = MAX_IMAGES - chat.files.length;
  if (images.length > room) toast(`${MAX_IMAGES} images au plus par message.`);
  for (const file of images.slice(0, Math.max(0, room))) chat.files.push({ file, url: URL.createObjectURL(file) });
  drawPendingImages();
}

function drawPendingImages() {
  const box = $('chat-pending');
  box.hidden = !chat.files.length;
  box.replaceChildren(...chat.files.map((f, i) => el('div', { class: 'pending-image' },
    el('img', { src: f.url, alt: `Image ${i + 1} à envoyer` }),
    el('button', { type: 'button', class: 'remove', 'aria-label': `Retirer l'image ${i + 1}`, onclick: () => { chat.files.splice(i, 1); drawPendingImages(); } }, '×'))));
  if ($('toast').classList.contains('show')) placeToast();
}

// On the Agent tab the toast sits 12 px above the composer (attached images included), measured: a text of several
// lines never hides under it (issue #580). Elsewhere, and while no composer shows (the list of conversations on a
// phone, the read-token card), it keeps its usual place, 24 px from the bottom.
function placeToast() {
  const t = $('toast');
  const strip = $('chat-pending');
  const box = !strip.hidden ? strip : $('chat-form');
  if (!threadShown() || needsReadToken() || !box.getClientRects().length) { t.style.setProperty('--toast-bottom', '24px'); return; }
  const top = box.getBoundingClientRect().top;
  t.style.setProperty('--toast-bottom', `${toastBottom(innerHeight, top, t.offsetHeight)}px`);
}
// A toast already shown moves with the screen under it: list, conversation, another tab.
function replaceToast() { if ($('toast').classList.contains('show')) placeToast(); }

// `again`: the unsent message « Renvoyer » sends again (issue #580), with its own images; the composer is not touched.
async function sendChat(text, withImages = true, again = null) {
  text = text.trim();
  const files = again ? again.files : withImages ? [...chat.files] : [];
  if ((!text && !files.length) || !app.current) return;
  if (chat.sending) return;
  // A click on the arrow (with a mouse): the keyboard stays in the box, never on the arrow it disables (lost to the page).
  if (document.activeElement === $('chat-send') && matchMedia('(pointer: fine)').matches) $('chat-input').focus({ preventScroll: true });
  if (slowKey(chat.open)) return sendSlow(text, files, { again, withImages }); // carried on where it is (issue #949)
  // The key's read (issue #737), the first time only: quick, and the message waits for it rather than leave the slow
  // way. Once read, the send starts at once (« Renvoyer » counts on its redraw before it moves the keyboard).
  const known = call('chatKey');
  if (known.reading || (known.configured && !known.state)) {
    const session = app.token, repo = chat.repo;
    await call('readChatKey');
    // Signed out (or another account), the project left, or sent twice meanwhile: this message is not sent.
    if (app.token !== session || !app.current || chat.repo !== repo || chat.sending || chat.live) return;
  }
  if (liveAddress()) return sendToServer(text, files, withImages, again);
  if (liveChat()) return sendFallback(text, files, withImages, again);
  return sendSlow(text, files, { again, withImages });
}

// The live chat exists but has no address yet (issue #737: the key cannot be read, or its deploy is still running):
// the message leaves by the slow path at once, with the line the live chat's fallback says.
function sendFallback(text, files, withImages, again) {
  const key = unsentKey(chat.open);
  if (again) chat.unsent.retry(key, again.id);
  if (withImages && !again) clearComposer();
  return fallBack(text, files, { again, run: chat.run = {}, key, paths: null, carried: carriedOver(chat.open, text), since: new Date().toISOString() });
}

// What a message takes along if it falls back: its live conversation's title and exchange. Read as it is sent, the
// owner may open another project before the chat server is found down (issue #992).
function carriedOver(sentTo, text) {
  const isNew = !sentTo || sentTo === 'new';
  const conv = !isNew && chat.conv?.id === sentTo ? chat.conv : null;
  const title = (!isNew && (conv ? conv.title : chat.list?.find((c) => c.key === sentTo)?.title)) || titleFrom(text || 'Image envoyée');
  return { title, context: conv ? contextBlock(serverMessages(conv)) : '' };
}

// The slow path in place of the live chat (issue #642), in a new issue carrying the live conversation's exchange.
// `paths`: the images already uploaded by the live send (null: sendSlow uploads them).
function fallBack(text, files, { again, run, key, paths, carried, since }) {
  stepSaid = SLOW_STEP.sent; // said with the fallback, in one sentence
  sayInChat(`${FALLBACK_SAID}. ${SLOW_STEP.sent}`);
  return sendSlow(text, files, { again, run, fallback: { key, paths, ...carried, since } });
}

const slowBody = (repo, text, paths, context = '') => [text, ...paths.map((p) => imageBlock(repo, p))].filter(Boolean).join('\n\n') + context;

// A new conversation of the slow path, on the project the message was written in.
async function createSlow(repo, title, body) {
  const issue = await api(`/repos/${repo}/issues`, { method: 'POST', body: JSON.stringify({ title, labels: [CHAT_LABEL], body }) });
  // Seen as it is, even when the owner left the project meanwhile: its answer will be a new one there (#664, #665).
  markFor(repo, issue.number, issue.comments || 0);
  return issue;
}

// Issue #992: the chat server was found down once the owner had left the project. The message leaves there all the
// same, without touching the project on screen.
async function fallBackAway(repo, session, text, paths, { title, context }) {
  try {
    await createSlow(repo, title, slowBody(repo, text, paths, context));
  } catch {
    return sayLostAway(repo, session);
  }
  markedAway(repo);
}

// A slow send failed after the owner left its project: its text is not kept, so it is said, with the project's name.
function sayLostAway(repo, session) {
  if (chat.session !== session) return; // signed out meanwhile: a project's name never shows on the login page
  toast(`Votre message n'est pas parti dans le projet « ${repo.split('/')[1]} ». Réécrivez-le dans ce projet.`);
}

// A message by the slow path: a new `factory:question` issue, or a comment on the open one.
// `fallback` (issue #642): the live chat did not answer this message, already on screen: { key, paths, title, context,
// since }. It always leaves in a new issue titled as its live conversation, carrying the previous exchange (`context`);
// `run` is the live send's, so leaving the project still stops what it shows. A failure keeps it on its live conversation.
async function sendSlow(text, files, { again = null, withImages = true, run = null, fallback = null } = {}) {
  const repo = chat.repo, session = chat.session;
  const marks = chat.later; // this project's marks, even once the owner went to another one
  const btn = $('chat-send');
  if (!run) run = chat.run = {};
  const gone = () => chat.run !== run; // the owner switched project: nothing below may touch the new one
  btn.disabled = true;
  chat.sending = true;
  const sentTo = fallback ? fallback.key : chat.open;
  let key = fallback ? fallback.key : unsentKey(chat.open);
  if (again && !fallback) chat.unsent.retry(key, again.id); // a fallback's was already marked by the live send
  marks.delete(sentTo); // writing again carries the conversation on: no end on the agent's previous turn (#521)
  // The composer empties at once and the message shows as being sent, in a new conversation too (issue #580).
  if (withImages && !again && !fallback) clearComposer();
  chat.pending = fallback
    ? { text, previews: files.map((f) => f.url), since: fallback.since, fellBack: true, title: fallback.title, earlier: contextMessages(fallback.context) }
    : { text, previews: files.map((f) => f.url), since: new Date().toISOString() };
  const mine = chat.pending; // cleared when the owner opens another conversation meanwhile
  drawChat();
  try {
    const open = fallback ? 'new' : chat.open, wasClosed = !fallback && chat.issue?.state === 'closed';
    const paths = fallback?.paths || await uploadImages(repo, files);
    if (chat.session !== session) return; // signed out during the images: nothing leaves (issue #992)
    const body = slowBody(repo, text, paths, fallback?.context);
    // Sent to the end even if the owner switched project meanwhile; only the screen updates below are skipped.
    if (typeof open !== 'number') {
      const issue = await createSlow(repo, fallback?.title || titleFrom(text || 'Image envoyée'), body);
      if (gone()) return void markedAway(repo);
      // The issue's description is the message. It opens unless the owner went elsewhere meanwhile (« Nouvelle
      // conversation » is offered as soon as a message falls back).
      if (chat.pending === mine) {
        chat.open = issue.number;
        chat.issue = issue;
        chat.comments = [];
      }
      chat.pending = null;
      if (fallback) chat.fellBack.set(issue.number, fallback.since);
      if (again) chat.unsent.remove(key, again.id);
      // Messages left unsent in the new conversation follow it; a fallback's stay in their live conversation.
      if (!fallback) {
        chat.unsent.rekey(key, issue.number);
        key = issue.number;
      }
    } else {
      if (wasClosed) await api(`/repos/${repo}/issues/${open}`, { method: 'PATCH', body: JSON.stringify({ state: 'open' }) });
      await api(`/repos/${repo}/issues/${open}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
      if (!gone()) chat.fellBack.delete(open); // the wait and its line were the first message's
      ownComment(repo, open); // the refresh below counts it again, but never runs once the owner left (review #665)
    }
    if (gone()) return;
    if (again) chat.unsent.remove(key, again.id);
    clearTimeout(chat.timer);
    chat.etags.clear();
    await refreshChat();
  } catch (e) {
    if (gone()) return sayLostAway(repo, session);
    chat.pending = null;
    marks.delete(sentTo); // the turn never happened: no end of conversation on top of this error (#521)
    chat.sending = false; // « Renvoyer » is drawn active
    keepUnsent(key, { text, files }, again, { kind: 'unsent', reason: errorText(e) });
  } finally {
    if (!gone()) { chat.sending = false; btn.disabled = false; }
  }
}

// GitHub answers (any status): the owner's own connection works, so a silent chat server is the chat server's fault.
const githubAnswers = () => fetch(`${API}/rate_limit`, { cache: 'no-store', headers: { authorization: `Bearer ${app.token}` } }).then(() => true, () => false);

// The open requests of the board shown, for the chat agent's duplicate check (issue #506); null when not loaded.
const boardRequests = (repo) => { const b = call('board'); return openRequests(b.repo === repo ? b.issues : null); };

// Sends a message to the chat server and shows the answer as it is written.
async function sendToServer(text, files, withImages, again = null) {
  if (chat.live) return;
  const repo = chat.repo, session = chat.session;
  const address = liveAddress(); // this session's: a sign-out meanwhile never sends to it again
  const btn = $('chat-send');
  const run = chat.run = {};
  // The owner switched project: the answer is still read to the end (the server stops the agent when the panel hangs
  // up), then saved on the project it belongs to, but nothing is shown or restored on the other project.
  const gone = () => chat.run !== run;
  btn.disabled = true;
  const isNew = !chat.open || chat.open === 'new';
  const key = unsentKey(chat.open);
  if (again) chat.unsent.retry(key, again.id);
  // The marks of this project, even once the owner went to another one (they are read from the browser each time).
  const marks = chat.later, sentTo = chat.open, carried = carriedOver(sentTo, text);
  marks.delete(sentTo); // writing again carries the conversation on (#521)
  // Its answer is on its way even if the owner goes to another project and back: no end meanwhile (#535).
  const streamed = isNew ? null : `${repo}:${chat.open}`;
  if (streamed) streaming.add(streamed);
  const flight = isNew && flights.set(repo, { run, title: titleFrom(text || 'Image envoyée') }).get(repo);
  // Kept here: a click on the open conversation clears chat.pending while the answer is on its way.
  const previews = files.map((f) => f.url);
  chat.pending = { text, previews };
  // Its title too: a click on « Nouvelle conversation » meanwhile clears chat.pending, not the row on its way.
  const live = chat.live = { text: '', status: files.length ? STEP.images : STEP.start, since: new Date().toISOString(), title: text ? titleFrom(text) : null };
  if (withImages && !again) clearComposer();
  drawChat();
  let answer = null;
  let reached = false; // the chat server took the request: a failure from here on is « L'agent n'a pas pu répondre »
  try {
    const paths = await uploadImages(repo, files);
    if (live.status !== STEP.start) { live.status = STEP.start; if (!gone()) drawLive(); }
    // Never the full token: without the read-only one there is no chat (issue #395).
    if (!app.readToken) throw Object.assign(new Error('Créez d\'abord le jeton de lecture avec le bouton ci-dessus.'), { readToken: true });
    // Issue #642: the chat server gets LIVE_WAKE_MS to answer (a cold start takes seconds), then it is down.
    const wake = new AbortController();
    const timer = setTimeout(() => wake.abort(), LIVE_WAKE_MS);
    let res = null, failed = null;
    try {
      res = await fetch(`${address}/chat`, {
        method: 'POST',
        signal: wake.signal,
        headers: { authorization: `Bearer ${app.readToken}`, 'content-type': 'application/json' },
        // The open requests of this project, so the agent never proposes a duplicate (issue #506).
        body: JSON.stringify({ repo, conversation: isNew ? null : sentTo, message: text, images: paths, openRequests: boardRequests(repo) }),
      });
    } catch (e) {
      failed = e;
    } finally {
      clearTimeout(timer);
    }
    const body = res && !res.ok ? await res.json().catch(() => ({})) : null;
    const down = { network: Boolean(failed) && !wake.signal.aborted, timedOut: Boolean(failed) && wake.signal.aborted, status: res?.status || 0, ours: typeof body?.error === 'string' };
    // Only the chat server is down (GitHub answers): the message leaves alone by the slow path, no longer awaited here.
    if (liveDown({ online: navigator.onLine, ...down }) && await githubAnswers()) {
      if (chat.session !== session) return; // signed out meanwhile: nothing leaves (issue #992)
      if (gone()) return void await fallBackAway(repo, session, text, paths, carried);
      chat.live = null;
      if (streamed) streaming.delete(streamed);
      await fallBack(text, files, { again, run, key, paths, carried, since: live.since });
      return;
    }
    if (failed) throw down.timedOut ? saidError(agentRefusal()) : failed;
    reached = true;
    if (res.ok && chat.pending && !gone()) { chat.pending.at = live.since; drawChat(); }
    if (!res.ok) {
      if (res.status === 401) throw Object.assign(saidError('GitHub a refusé votre jeton de lecture : il a sans doute expiré ou été supprimé. Créez-en un nouveau avec le bouton ci-dessus.'), { readToken: true });
      if (body.code === 'writable') throw Object.assign(saidError(WRITABLE_TOKEN), { readToken: true });
      if (body.code === 'classic') throw Object.assign(saidError(CLASSIC_TOKEN), { readToken: true });
      throw saidError(agentRefusal(res.status));
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const { events, rest } = ndjson(buffer + decoder.decode(value, { stream: true }));
      buffer = rest;
      for (const e of events) {
        if (e.type === 'status') live.status = liveStep(e.text, live.status);
        else if (e.type === 'delta') { live.text += e.text; live.status = STEP.writing; }
        else if (e.type === 'draft') { live.text = e.text; live.status = STEP.writing; }
        else if (e.type === 'reset') live.text = '';
        else if (e.type === 'answer') answer = e;
        else if (e.type === 'error') throw saidError(agentRefusal());
      }
      if (!gone()) drawLive();
    }
    if (!answer) throw saidError(ANSWER_CUT);
    // The answer is complete: from here on nothing may make the owner resend it (the issues would be made twice).
    live.status = STEP.saving;
    if (!gone()) drawLive();
    const id = conversationId(answer.conversation?.id, isNew ? null : sentTo);
    const { conv, saved } = await finishExchange(repo, id, { text, images: paths }, answer);
    // Its answer lives only on screen (or nowhere, on another project): never put away on top of it (#521, #535).
    if (!saved) marks.delete(conv.id);
    if (!gone()) {
      for (const [i, p] of paths.entries()) chat.images.set(p, Promise.resolve(previews[i]));
      chat.conv = conv;
      chat.open = conv.id;
      if (again) chat.unsent.remove(key, again.id);
      chat.unsent.rekey(key, conv.id); // messages left unsent in a new conversation follow it
      if (!saved) {
        toast('Réponse reçue, mais conversation non enregistrée. Ne renvoyez pas votre message.');
      }
      else {
        const c = { id: conv.id, key: conv.id, title: conv.title, updated: conv.updated, state: 'open' };
        chat.list = sortChats([c, ...(chat.list || []).filter((x) => x.key !== c.id)]);
        // Watched as it was written: seen. Finished while the owner was on another tab: the badge lights up.
        if (threadShown()) markServerSeen(c.id, c.updated);
        else if (!serverUnread(c, chat.seen)) markServerSeen(c.id, new Date(0).toISOString());
      }
    } else if (saved) {
      // Finished after the owner left the project (#664, #665): « never seen » in that project's own marks, so the
      // project list shows its new answer and the conversation is flagged once the owner is back.
      if (!serverUnread({ id: conv.id, updated: conv.updated }, marksOf(repo))) {
        markFor(repo, conv.id, new Date(0).toISOString());
        markedAway(repo);
      }
    }
  } catch (e) {
    marks.delete(sentTo); // the agent did not answer: the conversation stays open with the message to resend (#521, #535)
    if (gone()) return;
    if (e.readToken) readTokenRefused(e.message);
    chat.pending = null;
    chat.live = null; // « Renvoyer » is drawn active
    keepUnsent(key, { text, files }, again, {
      kind: failureKind({ reached, readToken: e.readToken }),
      reason: e.readToken ? TOKEN_REFUSED : errorText(e),
    });
  } finally {
    if (streamed) streaming.delete(streamed);
    // Back on its project meanwhile: no longer answering there.
    if (flight && flights.get(repo) === flight && flights.delete(repo) && gone() && chat.repo === repo && chat.list) drawChatList();
    if (!gone()) {
      chat.pending = null;
      chat.live = null;
      btn.disabled = false;
      drawChat();
      finishWhenDone();
    }
  }
}

const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const SAVE_TRIES = 5;

// After an answer: the panel saves the exchange on `factory-chat` with the full token (the chat server never writes).
// The requests the agent proposed are saved as cards waiting for the owner's click (issue #492), never created here.
// Never throws: a failure is said under the answer or in a toast.
async function finishExchange(repo, cid, mine, answer) {
  const proposals = wantedIssues(answer.issues);
  const tag = cardTag(); // the same card ids whether the answer is saved or only kept on screen
  const text = answer.text || '';
  const at = stamp();
  const base = newConversation(cid, mine.text || answer.conversation?.title || '', at);
  try {
    return { conv: await saveExchange(repo, cid, base, mine, text, at, proposals, tag), saved: true };
  } catch {
    const conv = addExchange(chat.conv?.id === cid ? structuredClone(chat.conv) : base, mine, `${text}\n\n_Cette réponse n'a pas pu être enregistrée._`, at, proposals, tag);
    conv.unsaved = true;
    return { conv, saved: false };
  }
}

// A JSON file of `factory-chat` with its sha (null when missing); never from the browser's cache (GitHub allows 60 s): an
// old sha would make every write of the retry fail.
const chatFile = (repo, path) => contentsJson(`/repos/${repo}/contents/${path}?ref=${CHAT_BRANCH}`);

// Writes `make(latest)` with the sha just read: GitHub refuses it if another save landed in between (another device,
// « Terminer »), and it starts again from the latest version.
async function writeChatFile(repo, path, make, message) {
  for (let attempt = 0; ; attempt++) {
    const { data, sha } = await chatFile(repo, path);
    let written;
    const next = make(data);
    try {
      written = await api(`/repos/${repo}/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message, branch: CHAT_BRANCH, content: toBase64(JSON.stringify(next, null, 1) + '\n'), ...(sha ? { sha } : {}) }) });
      if (!written) throw new Error('404'); // the branch vanished: not saved
      return next;
    } catch (e) {
      if (![409, 422].includes(e.status) || attempt >= SAVE_TRIES - 1) throw e;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1) * Math.random()));
    }
  }
}

async function ensureChatBranch(repo) {
  if (await api(`/repos/${repo}/branches/${CHAT_BRANCH}`)) return;
  const tree = await api(`/repos/${repo}/git/trees`, { method: 'POST', body: JSON.stringify({ tree: [
    { path: 'README.md', mode: '100644', type: 'blob', content: "# Discussions\n\nConversations du chat du tableau de suivi avec l'agent. Ne pas fusionner.\n" },
    { path: 'vercel.json', mode: '100644', type: 'blob', content: '{ "git": { "deploymentEnabled": false } }\n' },
  ] }) });
  const commit = await api(`/repos/${repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message: `chore(factory): ${CHAT_BRANCH} branch`, tree: tree.sha, parents: [] }) });
  await api(`/repos/${repo}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${CHAT_BRANCH}`, sha: commit.sha }) }).catch((e) => {
    if (e.status !== 422) throw e; // 422: created meanwhile
  });
}

async function saveExchange(repo, cid, base, mine, text, at, proposals, tag) {
  await ensureChatBranch(repo);
  const conv = await writeChatFile(repo, `chats/${cid}.json`, (latest) => {
    const next = addExchange(latest || structuredClone(base), mine, text, at, proposals, tag);
    next.id = cid; // a stored id is never trusted
    return next;
  }, `chore(factory): chat ${cid}`);
  await writeChatFile(repo, 'index.json', (index) => upsertIndex(index, conv), 'chore(factory): chat index');
  return conv;
}

// A conversation ended or reopened (`to`: its state, and why it ended, issue #944), on its own project even if the owner
// opens another one meanwhile: a live one in the branch's index, saved like any other write (another device may have
// saved it meanwhile), a slow one on its issue. False when a click on it is still being saved.
async function moveConversation(repo, id, to) {
  const key = flightKey(repo, id);
  if (chat.moving.has(key)) return false;
  chat.moving.add(key);
  try {
    if (!slowKey(id)) {
      await writeChatFile(repo, 'index.json', (index) => {
        if (!index) throw new Error('404');
        return index.map((c) => (c.id === id ? { ...c, ended: undefined, ...to } : c));
      }, 'chore(factory): chat index');
    } else {
      // Noted before the end: a request created is already noted by its card's choice.
      if (to.ended === 'owner') {
        await api(`/repos/${repo}/issues/${id}/comments`, { method: 'POST', body: JSON.stringify({ body: endedComment() }) });
        ownComment(repo, id);
      }
      await api(`/repos/${repo}/issues/${id}`, { method: 'PATCH', body: JSON.stringify({ state: to.state }) });
    }
  } finally {
    chat.moving.delete(key);
  }
  if (!app.token) return false; // signed out meanwhile: nothing more is shown
  if (chat.repo !== repo) return true;
  // Shown at once, even when a refresh is already running: it read the old state, and checks again at once.
  if (slowKey(id)) chat.etags.clear();
  const moved = (c) => ({ ...c, ended: undefined, ...to });
  if (chat.list) chat.list = sortChats(chat.list.map((c) => (c.key === id ? moved(c) : c)));
  if (chat.issue?.number === id) chat.issue = moved(chat.issue);
  chat.clicks = (chat.clicks || 0) + 1;
  drawChat();
  return true;
}

// The only two ends of a conversation (`by`, issue #944): « Terminer » ('owner'), or a request created from one of its
// cards ('created', issues #516, #655): then it stays on screen and `said` tells how it ended.
async function closeConversation({ id = chat.open, by, said }) {
  const repo = chat.repo;
  if (id == null || id === 'new' || (!slowKey(id) && !liveChat())) return;
  try {
    if (!await moveConversation(repo, id, { state: 'closed', ended: by })) return;
    if (by === 'owner') toast('Conversation rangée dans «\u00a0Terminées\u00a0»', { label: 'Annuler', run: () => reopenConversation(id, repo) });
    else toast(said);
    if (chat.repo !== repo) return;
    if (by === 'owner' && chat.open === id) $('chat').classList.remove('viewing');
    await refreshChat();
  } catch (e) {
    if (app.token) toast(`Impossible de terminer la conversation. ${errorText(e)}`);
  }
}

// « Rouvrir », or « Annuler » after « Terminer » (issue #944), on the conversation's own project. A request created before
// ends it no more.
async function reopenConversation(id, repo) {
  laterMarks(repo).delete(id);
  createdMarks(store, repo).reopened(id);
  if (threadShown()) $('chat-close').focus({ preventScroll: true }); // « Annuler » goes away under the keyboard
  try {
    if (!await moveConversation(repo, id, { state: 'open' })) return;
    toast('Conversation rouverte');
    if (chat.repo === repo) await refreshChat();
  } catch (e) {
    if (app.token) toast(`Impossible de rouvrir la conversation. ${errorText(e)}`);
  }
}

function clearComposer() {
  $('chat-input').value = '';
  chat.files = [];
  drawPendingImages();
  autosize();
}

function autosize() {
  const t = $('chat-input');
  t.style.height = 'auto';
  t.style.height = `${Math.min(t.scrollHeight, 200)}px`;
  if ($('toast').classList.contains('show')) placeToast();
}

$('chat-form').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('chat-input').value); });
$('chat-input').addEventListener('input', autosize);
// Enter sends on a computer (Shift+Enter for a new line); on a phone, Enter is a new line and the button sends.
$('chat-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) {
    e.preventDefault();
    $('chat-form').requestSubmit();
  }
});
$('chat-new').addEventListener('click', () => selectConversation('new'));
$('lightbox').addEventListener('click', () => $('lightbox').close());
$('lightbox').addEventListener('close', () => { $('lightbox-img').removeAttribute('src'); });
$('chat-back').addEventListener('click', () => { $('chat').classList.remove('viewing'); drawChatList(); replaceToast(); });
$('chat-feature').addEventListener('click', () => sendChat(ASK.feature, false));
$('chat-bug').addEventListener('click', () => sendChat(ASK.bug, false));
$('chat-attach').addEventListener('click', () => $('chat-file').click());
$('chat-file').addEventListener('change', (e) => { addImages(e.target.files); e.target.value = ''; });
$('chat-input').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.some((f) => f.type.startsWith('image/'))) { e.preventDefault(); addImages(files); }
});
for (const t of ['dragover', 'drop']) {
  document.querySelector('.chat-thread').addEventListener(t, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    if (t === 'drop') addImages(e.dataTransfer.files);
  });
}
$('chat-close').addEventListener('click', () => (closedHere(chat.open) ? reopenConversation(chat.open, chat.repo) : closeConversation({ by: 'owner' })));

// The arrow keys of the tab list click from code (untrusted): the keyboard stays on the tabs (WAI-ARIA tabs pattern).
$('tab-chat').addEventListener('click', (e) => selectTab('chat', e.isTrusted));

onReset(() => {
  clearTimeout(chat.timer);
  stepSaid = null; announced = { id: null, count: 0 };
  // Review #813: a send still running at the sign-out is « gone » (it writes no mark of a private project any more), and
  // the message being typed, its images and the unsent ones go with the session.
  chat.run = {};
  chat.session = {}; // a new one at each sign-out: the same token pasted again is not the same session (issue #992)
  flights.clear(); // a private project's message title goes with the session
  $('chat-input').value = '';
  // The images of a private project shown or attached stay in memory no longer (review #813).
  for (const p of chat.images.values()) Promise.resolve(p).then((u) => { if (typeof u === 'string' && u.startsWith('blob:')) URL.revokeObjectURL(u); }, () => {});
  chat.images = new Map();
  chat.files = [];
  chat.unsent = unsentBox();
});
onView((e) => {
  if (e.what === 'screen' && e.screen !== 'project-view' && document.body.classList.contains('chat-fullscreen')) setChatFull(false);
  if (e.what === 'general') {
    // The full screen removes the page's side margins: the general page never opens in it (review #556).
    if (e.general && document.body.classList.contains('chat-fullscreen')) setChatFull(false);
    // Back on « Agent »: the answer is on screen now, its badge and « Nouvelle réponse » go at once (review #556).
    if (e.was.general && !e.general && e.tab === 'chat' && e.screen === 'project-view' && app.current && chat.repo) refreshChat();
  }
  if (e.what === 'tab') {
    // Away from « Agent », the chat keeps being checked in the background so its badge can light up (issue #283).
    if (e.tab === 'chat') openChat(); else if (e.was.tab === 'chat') scheduleChat();
    // Issue #460: the « Agent » tab uses exactly the height left under the header.
    document.body.classList.toggle('chat-wide', e.tab === 'chat');
    if (e.tab !== 'chat') setChatFull(false);
    fitChat();
    replaceToast();
    if (e.tab === 'chat' && e.focus) focusChat();
  }
});
onUnsaved('message', () => Boolean($('chat-input')?.value.trim()) || chat.files.length > 0);
onUnsaved('answering', () => Boolean(chat.live));
// Unsent messages live in memory only: a reload would lose them (issue #580).
onUnsaved('unsent', () => chat.unsent.size > 0);
// On the Agent tab a toast sits above the composer (issue #580).
onToast(placeToast);
