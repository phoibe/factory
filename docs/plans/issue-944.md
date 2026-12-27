# Reopen a finished conversation and say why it ended — Implementation Plan

> **For agentic workers:** executed inline with executing-plans, in one go (four tasks, tests first in each).

**Goal:** a finished conversation of the « Agent » tab says why it ended, reopens in one click (or « Annuler » in the toast), and only the owner's « Terminer » or a request created from one of its cards can end it.

**Architecture:** the reason is stored with the close itself: `ended: 'created' | 'owner'` on the live `index.json` entry; on the slow path a hidden owner comment posted before the PATCH, read back by the pure `endedBy` of `panel/chat.mjs`. `panel/screen-chat.mjs` keeps one closing function (`closeConversation`, now with `by`) and gains its mirror `reopenConversation({ id, repo })`; `#chat-close` is one button whose word follows the state. `toast(msg, action?)` of `panel/common.mjs` can carry one real button.

**Tech Stack:** browser ESM, `node:test`, Playwright journeys (`e2e/fixture.mjs`); no new dependency.

**Spec:** factory issue #944, « Spec (version 1) » (`node .factory/scripts/thread.mjs 944`).

## Global Constraints
- Copy, exact (U+00A0 before « : » and inside « »): `Terminée\u00a0: demande créée`, `Terminée par vous`, `Conversation terminée`, buttons `Rouvrir` / `Terminer` / `Annuler`, error `Impossible de rouvrir la conversation. ${errorText(e)}`.
- After-await rule: every async path captures `repo`, `id` and the maps before its first `await`, and touches the screen only if `chat.repo === repo` afterwards. For another project's marks use fresh `laterMarks(repo)` / `createdMarks(store, repo)`, never `chat.later` / `chat.created` read after a wait.
- No new module-level memory: the in-flight guard is a `chat.toggling` Set, written in both `chat` initialisers (lines 86 and 108).
- Never `state_reason: 'not_planned'` (the agent's refused-ideas list reads it): close stays `completed`.
- Phone 320–390 px: the toast with its button neither scrolls sideways nor cuts; no style on a whole line.
- `npm test`, `npm run test:a11y`, `npm run test:e2e` whole on the final tree (large request), exit codes unfiltered.

## Review Focus
- `#toast` has `pointer-events: none` (panel/style.css:103): without a rule the « Annuler » button cannot be clicked.
- `createdMarks` drops any stored entry whose third value is not `'kept'`: the « quiet » flag needs the filter widened, or the mark (and its « Créée » card) is lost.
- A reopen clicked while a card of that conversation is still being created must not be closed again by that same `decide`.
- Slow path right after the write: `chat.issue.closed_at` and the mark comment are not in memory until the refresh; the reason must already be right.
- « Annuler » after a project switch writes to the captured project and draws nothing on the one on screen.

### Task 1: The reason, pure (`panel/chat.mjs`)
**Files:** Modify `panel/chat.mjs`; Test `test/panel-chat.test.mjs`.
**Produces:** `endedComment() -> string` (`<!-- factory-agent -->\n<!-- factory-ended: owner -->`); `endedBy(issue, comments) -> 'created' | 'owner' | null`; `endedSaid(by, cards) -> string`; `createdMarks(...).quiet(conv)` and `pending()` entries carrying `quiet: boolean`.
- [ ] Tests `endedBy`: owner mark then close → `'owner'`; created decision then close → `'created'`; owner mark, reopen, created decision, close → `'created'`; created, reopen, owner mark, close → `'owner'`; a mark or decision dated after `closed_at` is ignored; `closed_at` null/absent = no upper bound; a stranger's mark (`fromStranger`) and a mark inside a longer body are ignored (whole-body regex, like `DECISION`); open issue → `null`; nothing at or before the close but a created decision anywhere → `'created'`.
- [ ] Tests `endedSaid`: `'created'` and `'owner'` give their sentence; `null` with a card `state: 'created'` → created sentence; `null` without → `Conversation terminée`.
- [ ] Tests marks: `quiet('abc')` flags only pending keys starting with `abc:`; stored as `[k, url, 'quiet']`, read back, `keep` turns it `'kept'`; `upsertIndex` after a new exchange has no `ended`.
- [ ] `npm test -- test/panel-chat.test.mjs` fails, implement, passes. `chatMessages` must show nothing for the mark (assert it).

### Task 2: Close with its reason, reopen, one button (`panel/screen-chat.mjs`)
**Files:** Modify `panel/screen-chat.mjs`, `panel/index.html` (nothing but what the button needs); Create `e2e/reopen-conversation.e2e.mjs`; Modify `e2e/finish-conversation.e2e.mjs`.
- [ ] e2e first (live, `chatServer`): « Terminer » → notice `Terminée par vous`, button `Rouvrir`, index write has `ended: 'owner'`; « Rouvrir » → index write `state: 'open'` without `ended`, no comment, no `/chat` call, back among the open ones, still open after `page.reload()`; created request → `Terminée : demande créée` and `ended: 'created'`; reopen it, wait a refresh → no close written; then « Ignorer » on a waiting card → no close; then « Créer » on another → closed again.
- [ ] e2e slow (no chat server; issue PATCHes are recorded, not applied — assert on `writes`, and flip the fixture issue's `state`/`closed_at` in the journey when the screen must follow): « Terminer » writes the `endedComment()` POST then the PATCH closed, in that order; an old closed issue with a created decision shows `Terminée : demande créée`, one without shows `Conversation terminée`; « Rouvrir » writes one PATCH `{ state: 'open' }` and no comment; with the live chat on, a closed slow conversation shows the notice, « Rouvrir », and still « Pour continuer… ».
- [ ] e2e failure: the reopen write refused → error toast, button still `Rouvrir`, notice kept. Two fast clicks → one write.
- [ ] `closeConversation({ id, stay, said, by = 'owner' })`: `decide` and `finishWhenDone` pass `by: 'created'`. Live: index entry gets `state: 'closed', ended: by` (fold `closeServerConversation` into it or leave it called from here only), local `chat.list` too. Slow, `by === 'owner'` only: POST `endedComment()`, `ownComment(repo, open)`, push the returned comment into `chat.comments` if that issue is still the one in memory, then PATCH; locally `closed_at: new Date().toISOString()`.
- [ ] `reopenConversation({ id, repo })`: returns when `id` is null/`'new'`, when live without `liveChat()`, or when `chat.toggling` has it. One write: index entry `state: 'open'` minus `ended`, or PATCH `{ state: 'open' }` then `chat.etags.clear()`. Then `laterMarks(repo).delete(id)` and `createdMarks(store, repo).quiet(String(id))`. If `chat.repo === repo`: local state (`closed_at: null` on the issue), `drawChat()`, toast `Conversation rouverte`, `chat.clicks++`, `refreshChat()`. Catch → the error toast, state untouched.
- [ ] `recordCreated`: `if (wrote && !quiet) later.set(…)`. `decide`: capture `wasClosed = closedHere(open)` before its first wait and add `&& !wasClosed` to `finish` and to both `later.set` of a created request.
- [ ] `drawThread` / `drawServerChat`: `#chat-close` no longer hidden when closed; its text is `Rouvrir` or `Terminer` (same element: focus stays), `disabled` while `chat.toggling` has the conversation; the click listener picks reopen or close from `closedHere(chat.open)`. The closed notice is `endedSaid(…)`, shown in a read-only slow conversation too (today `readOnly()` hides it); `// on screen now` where the after-await test asks.
- [ ] Update the existing journeys that wait for « Écrivez un message pour la reprendre » or a hidden `#chat-close`.

### Task 3: « Annuler » in the toast (`panel/common.mjs`, `panel/style.css`)
**Files:** Modify `panel/common.mjs` (`toast(msg, action?)`, `action = { label, run }`), `panel/style.css`, `e2e/phone-widths.e2e.mjs`.
- [ ] e2e: after a click on « Terminer » the toast holds a `<button>` `Annuler`; clicking it reopens (index write open); open another conversation first, then « Annuler » → the first one reopens, the one on screen unchanged; switch project first → the write goes to the first project, nothing drawn; a conversation ended by a created request has no « Annuler »; sign out → toast empty.
- [ ] `toast`: text node plus the button when `action`; shown `Math.max(8000, …)` with an action; a click hides the toast at once and runs `action.run` once; any later `toast()` removes the button. CSS: `#toast button { pointer-events: auto; }`, styled from existing tokens.
- [ ] Only the click listener passes the action: `{ label: 'Annuler', run: () => reopenConversation({ id: open, repo }) }`, `open` and `repo` captured in `closeConversation` before its first wait. When the toast hides while its button has the focus, the focus goes to `#chat-close`.
- [ ] Phone journey at 320 and 390 px with the action toast shown: no side scroll, nothing cut.

### Task 4: The guarantee, the docs, the ceiling
**Files:** Create `test/chat-close-causes.test.mjs`; Modify `e2e/finish-conversation.e2e.mjs`, `GLOSSARY.md`, `docs/specs/`, `engine-ceiling.json`.
- [ ] Static test on `panel/*.mjs`: a conversation write of `state: 'closed'` (index map or issue PATCH `completed`) exists in `closeConversation` only (`screen-board.mjs`'s `not_planned` is a card, excluded by name); `closeConversation(` is called exactly three times: the `#chat-close` listener, `decide`, `finishWhenDone`; in the last two, behind `finishesConversation(`.
- [ ] e2e « rien d'autre ne termine une conversation » : an agent answer (with and without cards), a card ignored, a project switch and back, each followed by a refresh → no index write with `closed`, no PATCH closed.
- [ ] `GLOSSARY.md`, section « Discussion avec l'agent » : entry **Conversation terminée** (two causes, « Rouvrir », _À éviter_ : fermée, archivée). `DESIGN.md` does not describe toasts: untouched.
- [ ] `node .factory/scripts/specs.mjs save 944`, reread, `specs.mjs index`. `node scripts/engine-size.mjs --write` (one line of room today), then the PR summary section from `--base origin/main`: adds « Rouvrir », « Annuler », the reason; removes the message needed to reopen; duration unchanged.
- [ ] Full suites, then the PR ticks the spec's seven points one by one.

## Open points
- Raising `engine-ceiling.json` makes the PR wait for the owner's « ok » (CLAUDE.md): say so in plain French in the PR; no new setting, so judge whether `<!-- factory-engine-grows -->` applies (a button and a toast action, one obligation removed).
- Accepted limit: a `later` mark left in **another browser** (request created there mid-turn, tab closed before the end) can still close a conversation reopened here; fixing it needs a reopen date on both paths — not worth it now, say it in the PR.
- An owner mark whose PATCH then failed stays in the issue; a later close always writes something newer, so `endedBy` stays right, except a request created *before* that orphan mark and closed by `finishWhenDone` after it (reads « par vous »).
- A slow conversation closed by hand on github.com shows the last recorded reason, or `Conversation terminée`.
- The mark comment starts with `<!-- factory-agent -->` like a card decision, and `decide.mjs` ignores `reopened` on a question issue (no `closeReason` label): no agent starts. Confirm with one case in `test/relay-contract.test.mjs` if none covers a marked owner comment on a closed question.
