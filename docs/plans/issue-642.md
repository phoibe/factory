# Issue 642: the « Agent » tab back on the live chat, with real steps and an automatic slow-path fallback

> **For agentic workers:** REQUIRED SUB-SKILL: Use executing-plans to implement this plan in one go (medium request). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the panel recognises the chat server's address again (Modal now puts the region in it), so the « Agent » tab talks to the live chat; the waiting line shows the real steps in the owner's words; when the live chat does not answer, the message leaves alone through the slow path (a `factory:question` issue) and the screen says so.

**Architecture:** `panel/lib.mjs` accepts the region in the address, and the Pages workflow fails loudly when a published address is refused again. The server (`server/chat`) sends its steps in the owner's words. `panel/chat.mjs` gets the pure pieces (step words, usual waits, server-down rule, merged list, fallback context). `panel/screen-chat.mjs` stops choosing one mode for the whole tab: each conversation is live (string id, `factory-chat` branch) or slow (issue number), the list merges both, a slow one is read-only when the live chat exists, and `sendToServer` falls back to the slow path.

**Tech Stack:** browser ES modules without dependencies, `node --test`, Playwright journeys in `e2e/`, Python 3.12 + unittest for `server/chat`.

**Spec:** the last `<!-- factory-spec -->` comment of issue #642 (read it with `node .factory/scripts/thread.mjs 642`). Glossary entries « Discussion en direct », « Chemin lent », « Message non envoyé » and ADR `docs/adr/0032-…` are already merged.

## Global Constraints

- Copy, exactly (French typographic apostrophe is `'`, ellipsis is the single character `…`):
  - live steps: « J'envoie vos images… », « Je démarre… », « Je récupère le projet… », « Je lis la conversation… », « Je cherche dans le projet… », « Je lis le code… », « Je regarde votre image… », « J'écris la réponse… », « J'enregistre… »;
  - usual waits: « d'habitude, quelques secondes » (live), « d'habitude, environ 1 à 2 min » (slow);
  - slow steps: « Message envoyé, l'agent va démarrer… », then « L'agent a démarré, il lit le projet… » once `factory:running` is on the issue;
  - fallback line: « La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min » (no final period).
- The waiting line is « <step> <m:ss> · <usual> » in the existing `.thinking-meta` (elapsed restarts at each message, ticks every second, disappears with the answer). Between two steps it keeps the last step started: never « Réfléchit… » again, anywhere.
- Screen readers hear each new step once through `#chat-announce`; the ticking time is never in a live region.
- A missing or refused read token never triggers the fallback (the token card shows, as today); the full token is never sent to the chat server.
- No fallback once the chat server answered with a stream (`reached`): a cut answer, an `error` event, a refused message (400/403/413, any JSON `{ error }` of our server) stay « non envoyé » with « Renvoyer » / « Modifier ». An answer received but not saved never leaves again. A message gone by the slow path is no longer awaited from the live chat (the live request is aborted).
- No memory of an outage: every new message tries the live chat first.
- Out of scope: making the slow path faster; continuing a slow conversation in place; the chat agent's model; cards, « Terminées », images, copy, full screen.
- Commits: `git add` the files of the task **and** `.factory/journal`. Run tests with `npm test` / `node --test <file>` (the journal records them). `npm ci` once before the first e2e run (Playwright is not installed yet).

## Decisions taken where the spec is silent

1. **Server down** = the live request fails at the network level, or gets no response headers within `LIVE_WAKE_MS` = 45 000 ms (a cold start takes seconds), or answers 402/404/429/500/502/503/504 **without** our server's JSON `{ error }` body — **and** GitHub answers a quick `GET https://api.github.com/rate_limit` (otherwise it is the owner's own connection: « non envoyé », as today).
2. **Slow conversation while the live chat exists:** read-only. Under its messages a `.notice` says « Pour continuer, démarrez une nouvelle conversation : elle vous répondra en quelques secondes. » with a « Nouvelle conversation » button; the composer (`#chat-form`, `#chat-pending`) and the « En faire une fonctionnalité » / « C'est un bug » buttons are hidden; « Terminer » and its cards stay. Without a chat server (`chat-server.json` absent) the tab is the slow path as today, writable.
3. **Default conversation** when the tab opens (issue #477): the most recent *live* open one, never a slow one (they cannot be continued); else « Nouvelle conversation ».
4. **Context of a fallback from a live conversation:** `thread.mjs` strips every HTML comment, so the context is visible text placed after a hidden marker `<!-- factory-context -->` at the end of the issue body; the panel shows only what is before the marker. The new issue takes the live conversation's title (`titleFrom(text || 'Image envoyée')` for a new one).
5. The slow list reads `per_page=100` (about a hundred slow conversations in three weeks).
6. Glob and Grep both say « Je cherche dans le projet… »; an unknown tool emits no status (the line keeps its step). « Je démarre… » and « J'envoie vos images… », « J'écris la réponse… », « J'enregistre… » are the panel's own; the server sends « Je récupère le projet… », « Je lis la conversation… » and the tool steps.
7. The fallback keeps the message's original start time for the elapsed time (same message).

## Review Focus

1. Only the chat server unreachable vs the owner's whole connection lost: the first falls back, the second stays « Non envoyé. Connexion perdue, réessayez. » (Task 4 updates the `cut` helper of `e2e/unsent-message.e2e.mjs` so its 12 journeys still prove the second case; Task 4 journey 7 proves the first).
2. An answer received whose save fails: toast « Réponse reçue, mais conversation non enregistrée… », and no `factory:question` issue is ever created (Task 4, extra journey in `e2e/unsent-message.e2e.mjs`).
3. Old server words during a deploy (« Ouvre le projet… », « Réfléchit… », « Lit le code… »): ignored, the line keeps its step (`liveStep` unit test, Task 2).
4. Hidden factory notes inside the fallback context (an agent answer quoting `<!-- factory-spec -->`), written with the owner's full token, would count as his: `contextBlock` leaves no `<!--` after the marker (unit test, Task 2).
5. A refused read token (401 from the chat server) never creates a slow issue (assertion added in Task 4 to the 401 journey of `e2e/agent-token-refused.e2e.mjs`; `liveDown` unit case).

---

### Task 1: Recognise the chat server's address, loudly

**Files:**
- Modify: `panel/lib.mjs:191-193` (`chatServerUrl`)
- Modify: `.github/workflows/pages.yml` (new last step)
- Test: `test/panel-lib.test.mjs:153-157`, `test/chat-server.test.mjs`

**Interfaces:** Produces `chatServerUrl(url: string) -> string | null`, unchanged signature.

- [ ] **Step 1: failing tests.** In `test/panel-lib.test.mjs`, rename the test to `chatServerUrl accepts a Modal address with or without its region, or localhost` and add:
  ```js
  assert.equal(chatServerUrl('https://phoibe--factory-chat-web.us-east.modal.run'), 'https://phoibe--factory-chat-web.us-east.modal.run');
  for (const bad of ['https://x.us-east.modal.run.evil.example', 'https://a.b.c.modal.run', 'https://x.us_east.modal.run', 'http://x.us-east.modal.run']) assert.equal(chatServerUrl(bad), null);
  ```
  In `test/chat-server.test.mjs` add `test('the Pages deploy fails when the panel refuses the published chat server address', …)`: read `.github/workflows/pages.yml`, assert it contains `chatServerUrl(` and `_site/chat-server.json`, and that this check appears after `actions/deploy-pages` (index comparison), and has no `continue-on-error` in its step.
- [ ] **Step 2:** `node --test test/panel-lib.test.mjs test/chat-server.test.mjs` → FAIL (region refused; no step).
- [ ] **Step 3:** regex becomes `/^(https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)?\.modal\.run|http:\/\/localhost:\d+)$/`; update its comment (Modal adds the region, issue #642). Add a last workflow step « Chat server address » that does nothing without `_site/chat-server.json`, else runs `node --input-type=module -e "…"` importing `./panel/lib.mjs`, and on refusal prints `::error::Le tableau de bord ne reconnaît pas l'adresse du serveur de discussion : <url>` and exits 1 (after the deploy, so the panel is still published but the run is red).
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5:** commit `fix(panel): accept the chat server address with its region (#642)`.

### Task 2: Steps in the owner's words (server + pure panel helpers)

**Files:**
- Modify: `server/chat/core.py:54,85`, `server/chat/service.py:280,302`
- Modify: `panel/chat.mjs` (new exports; `chatMessages`; `defaultConversation`)
- Test: `server/chat/test_core.py`, `server/chat/test_service.py`, `test/chat-server.test.mjs`, `test/panel-chat.test.mjs`

**Interfaces — Produces (all exported from `panel/chat.mjs`):**
- `STEP = { images, start, project, conversation, search, code, image, writing, saving }` → the nine live-step strings, in that order (Global Constraints).
- `liveStep(text: string, current: string) -> string`: `text` when it is one of `Object.values(STEP)`, else `current`.
- `USUAL = { live, slow }`; `SLOW_STEP = { sent, started }`; `slowStep(issue) -> string`: `started` when the issue's labels include `factory:running`, else `sent` (issue may be null).
- `FALLBACK_SAID`, `CONTINUE_SAID` (Decision 2 text), `LIVE_WAKE_MS = 45_000`.
- `liveDown({ online = true, network = false, timedOut = false, status = 0, ours = false }) -> boolean` (Decision 1, without the GitHub probe).
- `CONTEXT_MARK = '<!-- factory-context -->'`; `contextBlock(messages: {who, text}[], max = 20000) -> string`: `''` without messages, else `\n\n${CONTEXT_MARK}\nÉchange précédent, dans la discussion en direct :\n\n` + one `[Vous] …` / `[Agent] …` paragraph per message, most recent kept within `max` characters (then a first line `(début de l'échange omis)`), every HTML comment removed (loop until stable, then drop a lone `<!--`).
- `chatMessages` shows an issue body only up to `CONTEXT_MARK`.
- `chatList(index, issues) -> entry[]`: live entries `{ ...e, key: e.id }` (from `index`), slow entries `{ ...i, key: i.number, updated: i.updated_at }` (from `conversations(issues)`, so PRs and strangers stay out); `sortChats(list)` orders open first, then `updated` most recent first; `chatList(null, null)` is `[]`.
- `defaultConversation(list, live: boolean) -> key | 'new'`: first open entry, skipping numeric keys when `live`.

- [ ] **Step 1: failing Python tests** (`test_core.py`): update `test_a_tool_call_shows_what_the_agent_does_and_resets_the_draft` to expect « Je cherche dans le projet… » for Grep, add Glob → « Je cherche dans le projet… », Read of a `.py` → « Je lis le code… », image Read → « Je regarde votre image… » (unchanged), and `test_an_unknown_tool_keeps_the_last_step`: tool `Bash` → `[{"type": "reset"}]`. In `test_service.py` `test_a_message_streams_the_answer…` add: `self.assertEqual([e["text"] for e in events if e["type"] == "status"][:2], ["Je récupère le projet…", "Je lis la conversation…"])`.
- [ ] **Step 2: failing node tests.** `test/chat-server.test.mjs`: `test('the chat server only sends steps the panel knows', …)` — collect every `"text": "…"` of a `"status"` event in `service.py`, every value of `STATUS` and the image text in `core.py` (regex over the sources, like `pythonProbes`), assert each is in `Object.values(STEP)` and none is `Réfléchit…`. `test/panel-chat.test.mjs`: `liveStep keeps the last step for words it does not know` (`liveStep('Réfléchit…', STEP.search) === STEP.search`, `liveStep('Ouvre le projet…', STEP.start) === STEP.start`, `liveStep(STEP.code, STEP.search) === STEP.code`); `slowStep says the agent started once it runs`; `liveDown only blames the chat server` with the cases: network → true; timedOut → true; 402/404/429/500/502/503/504 not ours → true; 503 ours, 401 ours, 403 ours, 413 ours, 400 → false; network with `online: false` → false; `contextBlock keeps the latest exchange without any hidden note` (empty → `''`; `<!-- factory-spec -->` in an agent text leaves no `<!--` after the marker; a 30 000-character history is cut to ≤ 20 000 + header, keeps the last message, starts with the omitted line); `chatMessages hides the fallback context` (body `'Ma question' + contextBlock([...])` → first message text `'Ma question'`); `chatList mixes live and slow conversations by date` (keys order as in the example: live `a` 2026-11-04 open, issues 5 open 2026-11-20, 9 open 2026-11-01, 3 closed 2026-11-25 → `[5, 'a', 9, 3]`); rewrite the `defaultConversation` test on `chatList` (`live=true` skips the slow 5 and returns `'a'`; `live=false` returns 5; empty → `'new'`).
- [ ] **Step 3:** `npm test` → those FAIL (run `python3 -m unittest discover -s server/chat` too; `test_service` is skipped without fastapi: `python3 -m pip install --user fastapi httpx` if the proxy allows, otherwise CI runs it).
- [ ] **Step 4:** `core.py`: `STATUS = {"Read": "Je lis le code…", "Grep": "Je cherche dans le projet…", "Glob": "Je cherche dans le projet…"}`, unknown tool → only the reset. `service.py`: the first status is « Je récupère le projet… », the one before launching claude « Je lis la conversation… ». Write the `chat.mjs` exports above; `serverList` stays (used by tests) or is replaced by `sortChats` if nothing else uses it.
- [ ] **Step 5:** `npm test` → PASS.
- [ ] **Step 6:** commit `feat(chat): steps in the owner's words, merged list and fallback helpers (#642)`.

### Task 3: One tab for both paths: list, slow conversations, waiting lines

**Files:**
- Modify: `panel/screen-chat.mjs` (header comment l.48-55, `isUnread`, `refreshServerChat`/`refreshChat`, `pickDefaultConversation`, `recordCreated`, `scheduleChat`, `thinkingMeta`, `decide`, `finishWhenDone`, `openThread`, `otherThread`, `answering`, `conversationCards`, `liveBubble`, `drawChatList`, `drawThread`, `thinkingBubble`, `drawServerChat`, `sendChat`, `sendToServer` statuses, `closeConversation`)
- Modify: `e2e/fixture.mjs`, `e2e/agent-comfort.e2e.mjs:99-110`
- Create: `e2e/chat-direct.e2e.mjs`

**Interfaces:** Consumes Task 2's exports. Produces in `screen-chat.mjs`: `const slowKey = (key) => typeof key === 'number'` (an issue conversation; a live one has a string id), `announceStep(text)` (calls `sayInChat` only when `text` differs from the last one announced; reset to null when the wait ends), `thinkingMeta(label, since, usual)`, and the fixture options below.

- [ ] **Step 1: fixture** (`e2e/fixture.mjs`, document each option in the header comment):
  - the `issues` list GET filters by `labels` when it is `factory:question` (as GitHub does), so board issues never show as conversations;
  - a `POST /repos/o/r/issues` with the `factory:question` label is still recorded in `writes`, and is created like the features: pushed into `issues` (number `100 + issues.length`, its title, labels, body) and answered `{ number, html_url, title, labels, state: 'open', body, comments: 0, created_at, updated_at }`;
  - `chatServer.steps: [[ms, event], …]`: the chat is served by a real local `http` server (port 0, same CORS headers, OPTIONS → 204, `/health` → 200) instead of the page route, because `route.fulfill` sends the body at once; `chat-server.json` gives `http://localhost:<port>`; each event is written `ms` after the previous one, then the usual `delta` / `answer` / `done`; `chatCalls` is filled the same way; close it in `finally`;
  - `chatServer.down` (read at each request): the `/chat` call is recorded in `chatCalls`, then aborted with `connectionrefused`;
  - `chatServer.saveDelay`: ms before answering a `factory-chat` PUT.
- [ ] **Step 2: failing journeys** in `e2e/chat-direct.e2e.mjs` (header comment: journeys of issue #642; reuse the `send`/`agent` helpers style of `e2e/read-token.e2e.mjs`; record every `.thinking-meta` text with a `MutationObserver` installed by `page.addInitScript` into `window.__steps`):
  1. `j'envoie « Quels onglets a le tableau de bord ? » : la réponse commence à s'écrire en quelques secondes, sans rester sur « Réfléchit… »` — the answer text is visible within 5 s, `chatCalls.length === 1`, no write creates a `factory:question` issue, no recorded step contains `Réfléchit`.
  2. `pendant l'attente, une seule ligne change d'étape, avec le temps écoulé et « d'habitude, quelques secondes »` — `steps` of 700 ms: status `Je récupère le projet…`, `Je lis la conversation…`, `Je cherche dans le projet…`, `Je lis le code…`, delta `Voici`; `saveDelay: 1500`. Wait in order for each of `Je démarre…`, the four server steps, `J'écris la réponse…`, `J'enregistre…`, each matching `/^<step> \d:\d\d · d'habitude, quelques secondes$/` with `.thinking-meta` count 1; then count 0 once the answer is saved; `#chat-announce` said `Je lis le code…` at its turn.
  3. `je joins une image et demande ce qu'elle montre : la ligne passe par « J'envoie vos images… » puis « Je regarde votre image… »` — `writeDelay: 1000` (the image upload), `steps` with status `Je regarde votre image…`; image added with `#chat-file` `setInputFiles` (PNG as in `e2e/unsent-message.e2e.mjs`); both steps appear, in that order, in `window.__steps`.
  4. `sur un navigateur où je n'ai jamais créé le jeton de lecture, l'onglet « Agent » affiche la carte pour le créer ; une fois créé, la discussion s'affiche et répond en direct` — `readToken: false`; card heading `Un jeton de lecture pour discuter`; paste `github_pat_lecture`, « Valider le jeton »; send; answer shown and `chatCalls[0].token === 'Bearer github_pat_lecture'`.
  5. `la liste montre mes conversations des trois dernières semaines et celles du début novembre, mélangées par date ; une ancienne se relit et sa carte « Créer cette demande » reste cliquable` — before `goto`, `chatBranch.index`/`chats` hold one live conversation 24 days old (« Début novembre »); `issues` hold slow ones (`factory:question`) 2 and 30 days old, the 2-day one with an agent comment carrying a `<creer-issue type="feature" titre="Exporter">` block; the `.conv` titles read, in order: slow 2 d, live 24 d, slow 30 d; open the 2-day one, read its answer, click « Créer cette demande » → a write `POST /repos/o/r/issues` titled `Exporter`.
  6. `dans une conversation passée par le chemin lent, l'écran me propose de démarrer une nouvelle conversation pour continuer ; celle-ci répond en direct` — open a slow conversation: `.notice` with `CONTINUE_SAID`, `#chat-form` hidden, `#chat-feature` hidden; click the « Nouvelle conversation » button inside `#chat-messages`; send; live answer shown, `chatCalls.length === 1`.
- [ ] **Step 3:** `npm ci` (once), then `node --test e2e/chat-direct.e2e.mjs` → 1, 2, 3, 5, 6 FAIL (4 may already pass, the fixture's address being localhost: it stays as the guard of criterion 4).
- [ ] **Step 4: implement** in `screen-chat.mjs`:
  - `refreshChat` reads, when `chat.server` is set, `index.json` (as `refreshServerChat` does) **and** the slow list (`per_page=100`), else the slow list only; `chat.list = chatList(index, issues)`; then loads the open conversation by its key's type (string → `chats/<id>.json` with the existing rules; number → issue + comments, as today). Every `chat.server ? …` that is about *one* conversation becomes a test of its key (`slowKey`); the ones about the tab (`needsReadToken`, warm-up, `sendToServer`'s fetch) keep `chat.server`. In `recordCreated` a key part of digits only is an issue.
  - Rows use `c.key` and `c.updated`; `isUnread(c)` picks `unread` / `serverUnread` by key; `pickDefaultConversation` calls `defaultConversation(chat.list, Boolean(chat.server))`; after a saved live answer, the new entry `{ …, key: conv.id }` goes into the list with `sortChats`.
  - `scheduleChat`: 4 s while a slow answer is awaited (pending, open issue thinking, or a listed issue running), else 30 s with a chat server, else 15 s / 30 s away as today.
  - Slow conversation with `chat.server` set: Decision 2 (notice + button calling `selectConversation('new')`, composer, feature and bug buttons hidden; the notice replaces « Conversation terminée… » for a closed one); `sendChat` ignores a send there.
  - `thinkingMeta(label, since, usual)`; live bubble: `thinkingMeta(live.status, live.since, USUAL.live)`; slow: `thinkingBubble(since, label)` with `slowStep(chat.issue)` (or `SLOW_STEP.sent` while the message is pending) and `USUAL.slow`. Remove every « Réfléchit… » literal and the old `USUAL_WAIT`.
  - `sendToServer` statuses: start with `files.length ? STEP.images : STEP.start`, `STEP.start` right after the upload, `live.status = liveStep(e.text, live.status)` on `status`, `STEP.writing` on `delta`/`draft`, `STEP.saving` once the answer is complete; `announceStep` on each change (live and slow).
  - Update the header comment (live chat is the normal path, issues are its fallback, list merged).
- [ ] **Step 5:** update `e2e/agent-comfort.e2e.mjs` « pendant l'attente… » to expect `/^L'agent a démarré, il lit le projet… 0:4\d · d'habitude, environ 1 à 2 min$/` (its issue runs). Run `node --test e2e/chat-direct.e2e.mjs e2e/agent-comfort.e2e.mjs e2e/unsent-message.e2e.mjs e2e/finish-conversation.e2e.mjs e2e/agent-badge.e2e.mjs e2e/read-token.e2e.mjs` and `npm test` → PASS.
- [ ] **Step 6:** commit `feat(chat): live and slow conversations in one list, real steps while waiting (#642)`.

### Task 4: Automatic fallback to the slow path

**Files:**
- Modify: `panel/screen-chat.mjs` (`sendChat` → extract `sendSlow`; `sendToServer`; `drawThread`; `resetChat`)
- Modify: `e2e/chat-direct.e2e.mjs`, `e2e/unsent-message.e2e.mjs:33,38`, `e2e/agent-token-refused.e2e.mjs`

**Interfaces:** Consumes `liveDown`, `LIVE_WAKE_MS`, `FALLBACK_SAID`, `contextBlock`, `CONTEXT_MARK`, `SLOW_STEP`, `USUAL`. Produces `sendSlow(text, files, { again = null, withImages = true, run = null, fallback = null })` where `fallback = { key, paths, title, context, since }`; `chat.fellBack: Set<number>` (reset in `resetChat`).

- [ ] **Step 1: failing journeys** appended to `e2e/chat-direct.e2e.mjs`:
  7. `quand le serveur de discussion est coupé, un message envoyé affiche « La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min », puis l'attente du chemin lent, et la réponse finit par arriver sans toucher « Renvoyer »` — `chatServer: { answer: 'Bonjour.', down: true }`, `comments: {}`; send `Quels onglets a le tableau de bord ?`; `.notice` with `FALLBACK_SAID`; `.thinking-meta` `/^Message envoyé, l'agent va démarrer… \d:\d\d · d'habitude, environ 1 à 2 min$/`; a write created a `factory:question` issue whose body starts with the message; give that issue `factory:running` → the line becomes `L'agent a démarré, il lit le projet… …`; add an agent comment (`<!-- factory-agent -->\nTrois onglets.`), `comments: 1`, remove `factory:running` → `Trois onglets.` shows; `.msg.unsent` count 0; `chatCalls.length === 1`.
  8. `le serveur rallumé, le message suivant repart en direct` — same start until the slow issue exists; `chatServer.down = false`; « Nouvelle conversation » in the thread; send; live answer shown, `chatCalls.length === 2`, only one `factory:question` issue written.
  Plus, in the same file, `secours au milieu d'une conversation en direct : mon message part dans une nouvelle conversation au même titre, qui donne à l'agent l'échange qui précède` — a live conversation already answered once (`chatBranch`), then `down = true`, send: the issue title equals the live title, its body contains `CONTEXT_MARK` and the previous answer, and the screen shows the new conversation with only my new message in my bubble.
  Review Focus tests: in `e2e/unsent-message.e2e.mjs`, `cut` also aborts `https://api.github.com/rate_limit` and `restore` unroutes both (the owner's connection is lost: no fallback); add `une réponse arrivée mais pas enregistrée ne repart jamais par le chemin lent` (`failing` on the `chats/…json` PUT: toast shown, no `factory:question` write). In `e2e/agent-token-refused.e2e.mjs`, the 401 journey also asserts no `factory:question` write.
- [ ] **Step 2:** `node --test e2e/chat-direct.e2e.mjs e2e/unsent-message.e2e.mjs` → 7, 8 and the mid-conversation journey FAIL.
- [ ] **Step 3: implement.**
  - `sendSlow` is the current issue body of `sendChat` (`sendChat` keeps its guards, then calls `sendToServer` for a live key with a chat server, else `sendSlow`). With `fallback`: reuse `run` (so `gone()` still means « the owner left the project »), do not clear the composer or upload again (`paths`), always create a new issue with `fallback.title` and body `[text, …images].join('\n\n') + fallback.context`, keep unsent messages on `fallback.key` (no rekey; a failure is kept there as `unsent`), `chat.pending = { text, previews, since: fallback.since, fellBack: true, title }`, add the new number to `chat.fellBack`, open it (`chat.open = number`).
  - `sendToServer`: an `AbortController` aborts the fetch after `LIVE_WAKE_MS` without headers (`timedOut`); a rejected fetch is `network`; a non-OK answer reads its JSON (`ours = typeof body.error === 'string'`). When `liveDown({ online: navigator.onLine, … })` and `GET /rate_limit` with `app.token` answers (any HTTP status), then: `chat.live = null`, drop the `streaming` mark, `sayInChat(FALLBACK_SAID)`, and `await sendSlow(text, files, { again, run, fallback: { key, paths, title, context, since: live.since } })` with `title = chat.conv?.title || entry title || titleFrom(text || 'Image envoyée')` for a live key, and `context = contextBlock(serverMessages(chat.conv))` when the open conversation is that live one; then return. Otherwise the error goes on as today (`reached`, read token, `agentRefusal`).
  - `drawThread`: the issue view also draws while `chat.pending?.fellBack` (title `pending.title`, my message, the `FALLBACK_SAID` notice, the slow line); for an issue in `chat.fellBack` the notice stays above the line while its answer is awaited.
- [ ] **Step 4:** `node --test e2e/chat-direct.e2e.mjs e2e/unsent-message.e2e.mjs e2e/agent-token-refused.e2e.mjs` and `npm test` → PASS.
- [ ] **Step 5:** commit `feat(chat): fall back to the slow path when the live chat does not answer (#642)`.

### Task 5: Design and product documents, whole suite

**Files:** Modify `DESIGN.md:196,198` (« Issue 460 additions ») and the « Discussion (onglet « Agent ») » layout section; `PRODUCT.md:36` (+ one bullet).

- [ ] **Step 1:** `DESIGN.md` « Attente » becomes: one line under the message, « Je démarre… 0:03 · d'habitude, quelques secondes », the nine live steps in order (Global Constraints), the last step kept between two steps, the time in mono, the line gone with the answer; by the slow path « Message envoyé, l'agent va démarrer… » then « L'agent a démarré, il lit le projet… » · « d'habitude, environ 1 à 2 min »; the fallback line « La discussion en direct ne répond pas : réponse plus lente, environ 1 à 2 min » as a `.notice` above it; screen readers hear each step once. In « Message non envoyé », « au-dessus de « Réfléchit… » » → « au-dessus de la ligne d'attente ». Layout section: a slow conversation shows, under its messages, the notice and the « Nouvelle conversation » button instead of the composer.
- [ ] **Step 2:** `PRODUCT.md`: « en mode de secours » → « par le chemin lent »; add a bullet: the « Agent » tab answers through the live chat in a few seconds with a line saying each step; when it does not answer, the message leaves alone by the slow path (about 1 to 2 min) and the screen says so; conversations of both paths are listed together by date, a slow one is reread and continues in a new conversation; no permanent service (the server sleeps after 10 minutes).
- [ ] **Step 3:** `npm test`, `npm run test:e2e`, `npm run test:a11y`, `npm run lint` → all PASS (fix any journey broken by the fixture's label filter or the new step words; never weaken an assertion of another issue).
- [ ] **Step 4:** commit `docs: live chat waiting line and slow-path fallback (#642)`.
