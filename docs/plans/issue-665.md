# Nombre de nouvelles réponses sur chaque projet de la liste (#665) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (medium request: one `code` agent runs the whole plan in one go, no parallel tasks; TDD: failing test first, every task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every project of the project list shows the same dark number as the « Agent » tab (new agent answers in still-open conversations, read state per device), and on a phone a dark dot on the arrow next to the project name says another project has one.

**Architecture:** the count becomes one pure function in `panel/chat.mjs` (`unreadCount(list, seen)`), used by the « Agent » tab and by the project list. The open project's count is pushed by the chat itself (`setUnread`, in the same statement that paints the tab badge, so both vanish together). The other projects' counts are computed inside the existing dots round (`refreshDots`, 10–30 s) from the open-issues list that round already downloads and from the read marks kept in `localStorage` (`factory.chat.seen.<repo>`).

**Tech Stack:** plain browser modules, no dependency, `node --test`, Playwright e2e (`CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/<file>`).

**Spec:** issue #665, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 665`); glossary « Nombre de nouvelles réponses », « Point d'état », « Liste des projets » (already written, commit b78f56b).

## Decisions taken here

- **Data source = what the dots round already reads.** `projectDotOf` downloads `/repos/<repo>/issues?state=open` (ETag, free 304). The slow conversations are the `factory:question` issues of that list, with their `comments` count: **zero extra request**. The chat's own list (`labels=factory:question&state=all`, top 100) is not read for the other projects.
- **Live conversations (chat server) cost one conditional read, only when it can matter.** `index.json` of the `factory-chat` branch is read for another project only if a chat server is configured **and** this device holds at least one live read mark for that project (a conversation never shown on this device is never flagged, so without a mark the live count is 0 by construction). With its ETag the read is a free 304 while nothing changed. A project without marks, or without the branch, costs nothing (no 404 every 10 s).
- **The count is the tab's count**: the number of open conversations holding an answer not yet seen (what `drawChatList` computes today with `open.filter(isUnread).length`), not a number of messages.
- **Answer finished after the owner left the project (live mode):** today no read mark is written when `gone()`. The mark « never seen » (`new Date(0)`) is then written in the left project's own `localStorage` key, so the list flags it.
- **Arrow dot priority (phone):** red/blue (unchanged) > orange « pas vu par le serveur de dev » (unchanged, #504) > dark dot. Dark dot only for OTHER projects.
- **Texts:** badge `title` and `aria-label`: « 1 nouvelle réponse » / « N nouvelles réponses ». Dark dot: « Un autre projet a une nouvelle réponse ».

## Global Constraints

- Never blue nor red: badge = existing `.badge` (background `var(--text)`, text `var(--bg)`), dark dot = `var(--text)`. No « 0 ». No sound, notification, nor `document.title` change.
- Status dots (red/blue/grey), project order, and what a click opens (« Suivi ») do not change.
- A failed check keeps the last known number, shows no error, no toast.
- Read marks stay per device (`localStorage`), key `factory.chat.seen.<repo>` unchanged (existing marks keep working).
- Do not edit `.factory/` nor `.claude/skills/`. Code, commits in English; test names in French. Run Playwright with `CHROMIUM_PATH=/opt/pw-browsers/chromium` and `timeout 300`; never `playwright install`.

## Review Focus

1. `localStorage` mark absent, not JSON, or not an object → count 0, nothing thrown (unit, Task 1).
2. `index.json` or the issues read fails for a project → its number stays, its dot logic is untouched, no toast (unit `nextDots` with `undefined` + e2e « échec », Task 2).
3. Long project name + two-digit number + the orange « ! » of #504 on the same 240 px row → name cut by « … », number and « ! » whole, inside the row (e2e, Task 2).
4. Live answer finishing after the owner switched project → flagged on the left project (e2e, Task 2).
5. The open project has a new answer and no other project has → no dark dot on the arrow (unit `switchMark`, Task 1).

---

### Task 1: pure logic

**Files:**
- Modify: `panel/chat.mjs` (next to `unread` / `serverUnread`, ~line 139), `panel/projects.mjs` (next to `othersDot`)
- Test: `test/panel-chat.test.mjs`, `test/panel-projects.test.mjs`

**Interfaces (Produces):**
- `chat.mjs`
  - `seenKey(repo: string): string` → `` `factory.chat.seen.${repo}` ``
  - `readSeen(text: string | null): object` → parsed marks, `{}` when null, invalid JSON, array or non-object
  - `isUnread(c, seen): boolean` → `typeof c.key === 'number' ? unread(c, seen) : serverUnread(c, seen)`
  - `unreadCount(list, seen): number` → entries with `state === 'open'` and `isUnread` (`list` null → 0)
  - `unreadLabel(n: number): string` → `''` for 0, `'1 nouvelle réponse'`, `'2 nouvelles réponses'`
  - `hasLiveMarks(seen): boolean` → some key is not all digits (slow marks are issue numbers)
  - `questionIssues(issues): Array` → issues carrying `LABEL` (labels as objects or strings)
- `projects.mjs`
  - `othersUnread(counts: Map<string, number>, current: string): boolean` → another project has a count > 0
  - `switchMark({ other, warn, unread }): { kind: 'blocked' | 'yours' | 'warn' | 'unread', label: string } | null` → `other` (`'blocked'|'yours'|null`) first with the existing `OTHERS` texts, then `warn` (« Un autre projet n'est pas vu par le serveur de dev »), then `unread` (« Un autre projet a une nouvelle réponse »), else `null`. Move the `OTHERS` / `OTHER_FORGOTTEN` strings from `screen-projects.mjs` into `projects.mjs`.
  - counts reuse `nextDots(prev, results)` as is (`undefined` keeps the last known value).

- [ ] **Step 1: failing unit tests** (names in French), in `test/panel-chat.test.mjs`:
  - `le nombre de nouvelles réponses compte les conversations encore ouvertes qui ont une réponse non lue, lentes et instantanées` — list `[{key:7,number:7,state:'open',comments:2}, {key:8,number:8,state:'open',comments:0}, {key:'a-1',id:'a-1',state:'open',updated:'2026-12-01T10:00:00Z'}, {key:9,number:9,state:'closed',comments:5}]`, seen `{7:1, 8:0, 'a-1':'2026-12-01T09:00:00Z', 9:1}` → `2`; seen `{}` → `0`; `unreadCount(null, {})` → `0`.
  - `une conversation terminée ne compte plus` — same list with 7 `state: 'closed'` → `1`.
  - `« 1 nouvelle réponse », « 2 nouvelles réponses », rien pour zéro` — `unreadLabel`.
  - `des marques de lecture absentes ou abîmées valent aucune marque` — `readSeen(null)`, `readSeen('{oops')`, `readSeen('[1]')`, `readSeen('3')` → `{}`; `readSeen('{"7":1}')` → `{7:1}`.
  - `hasLiveMarks` (`{7:1}` false, `{7:1,'a-1':'…'}` true) and `questionIssues` (keeps `factory:question` only, labels as `{name}` or strings).

  In `test/panel-projects.test.mjs`:
  - `le point sombre de la flèche ne tient compte que des autres projets` — `othersUnread(new Map([['o/a',1],['o/b',0]]), 'o/a')` false, with `'o/b'` true.
  - `sur la flèche, rouge ou bleu passe avant l'orange, qui passe avant le point sombre` — `switchMark` for the four cases + `null`; the unread label is exactly `Un autre projet a une nouvelle réponse`.
  - `un projet dont la vérification a échoué garde son nombre` — `nextDots(new Map([['o/a',2]]), new Map([['o/a',undefined]]))` keeps 2; `0` replaces it.
- [ ] **Step 2:** `node --test test/panel-chat.test.mjs test/panel-projects.test.mjs` → FAIL (missing exports).
- [ ] **Step 3:** implement the exports above.
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5:** commit `feat(panel): pure count of new answers per project (#665)`.

### Task 2: the number in the project list, the dark dot on the phone arrow

**Files:**
- Create: `e2e/unread-replies.e2e.mjs`
- Modify: `panel/github.mjs`, `panel/screen-chat.mjs`, `panel/screen-projects.mjs`, `panel/style.css`

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces: `provide('setUnread', (repo, n) => …)` and `provide('unreadOf', (repo) => number)` in `screen-projects.mjs`; `provide('chatServer', () => chat.server)` in `screen-chat.mjs`; `branchJson(repo, path, cache)` exported from `github.mjs`.

- [ ] **Step 1: write `e2e/unread-replies.e2e.mjs`** (style of `e2e/agent-badge.e2e.mjs` and `e2e/dots-refresh.e2e.mjs`; no fixture change needed).
  Setup: project A = `o/r` (the fixture's full project), project B = `o/alpha`, `repos: ['o/alpha', 'o/r']`, desktop `viewport: { width: 1280, height: 800 }`, B open via `localStorage.setItem('factory.project', 'o/alpha')`, marks via `localStorage.setItem('factory.chat.seen.o/r', JSON.stringify({ 7: 1 }))`. `issues` of A: conversation `issue(7, 'Combien de demandes en cours ?', ['factory:question'], { comments: 1 })` plus `issue(3, 'Spec', ['factory:feature', 'factory:spec-review'])` (blue dot). `reply()` as in agent-badge: push the agent comment into `comments[7]`, `comments = 2`, `updated_at = now`. Locators: `rowA = page.locator('#projects [data-repo="o/r"]')`, `rowA.locator('.badge')`, tab badge `#tab-chat #chat-badge:not([hidden])`. Waits for a round: `timeout: 15_000`.
  One test per criterion, named with its words:
  1. `sur le projet B, une réponse arrive sur le projet A : un « 1 » apparaît sur A dans la liste, sans recharger` — no `.badge` on A at start; `reply()`; badge text `1`, placed right of `.pname` (bounding boxes), row of B has no badge.
  2. `le point de couleur de A reste inchangé` — `.pdot-yours` on A before and after the number appears.
  3. `au survol du nombre, « 1 nouvelle réponse »` — badge `title` and `aria-label` equal `1 nouvelle réponse`; with a second conversation 8 answered too (`seen {7:1, 8:0}`, both bumped) → text `2`, `2 nouvelles réponses`.
  4. `un clic sur A l'ouvre sur « Suivi », le « 1 » est toujours là dans la liste et sur l'onglet « Agent »` — tab « Suivi » `aria-selected="true"`, `#tab-chat` text `/^Agent\s*1$/`, row badge `1`.
  5. `en ouvrant l'onglet « Agent », la réponse est à l'écran et le nombre disparaît aux deux endroits` — after 4, click « Agent », wait `.msg.agent` « Deux demandes. », then both badges detached within 5 s.
  6. `si je reste sur la conversation pendant que la réponse arrive, aucun nombre n'apparaît` — A open on « Agent » with conversation 7 on screen, `reply()`, answer visible, wait 3 s: no row badge, no tab badge.
  7. `une conversation terminée ne compte plus` — on B with « 1 » on A, `issues[0].state = 'closed'` → row badge detached within 15 s.
  8. `sur téléphone, un point sombre sur la flèche signale la réponse d'un autre projet ; toucher le nom ouvre la liste avec le nombre` — `viewport: { width: 390, height: 800 }`, A without the spec issue; `#switch-dot.pdot-unread` visible, `aria-label` `Un autre projet a une nouvelle réponse`; click `#project-switch`; `#projects-dialog-list [data-repo="o/r"] .badge` text `1`.
  9. `sur téléphone, un point rouge ou bleu sur la flèche reste prioritaire` — A with the spec issue: `#switch-dot` has `pdot-yours`, not `pdot-unread`; the list still shows « 1 » on A.
  10. `le titre de l'onglet du navigateur ne change pas` — `await page.title()` equal before and after the number appears.
  11. `en thème sombre, le nombre et le point sombre restent lisibles` — `device: { colorScheme: 'dark' }` (as `e2e/quota-gauges.e2e.mjs`): contrast badge text / badge background ≥ 4.5, badge background / row background ≥ 3; phone: `#switch-dot` background / header background ≥ 3. Same assertions in light.

  Review Focus tests in the same file:
  - `si GitHub ne répond plus pour un projet, son nombre reste affiché, sans message d'erreur` — pass `failing = new Set()`, after « 1 » shows `failing.add('/repos/o/r/issues')`, wait 16 s: badge still `1`, `#toast` without class `show`.
  - `un nom de projet long est coupé par « … » avant le nombre` — the fixture names its full project `r`, so the long name is put in the drawn row: 12 conversations of A answered (text `12`), then `page.evaluate` sets the `.pname` text of `#projects [data-repo="o/r"]` to `un-nom-de-projet-vraiment-tres-long-pour-la-colonne`; assert `.pname` `scrollWidth > clientWidth` with `text-overflow: ellipsis`, the badge whole (width ≥ 18) and its right edge ≤ the row's right edge.
  - `en mode instantané, une réponse terminée après avoir quitté le projet est signalée sur ce projet` — `chatServer: { delay: 2500, answer: 'Deux demandes.' }`, A open, « Agent », « Nouvelle conversation », send, click project `alpha` in the list at once; within 20 s row A shows `1`.
  - `sans conversation instantanée lue sur cet appareil, aucun fichier de discussion des autres projets n'est lu` — `chatServer: {}`, B open, two rounds (25 s): `reads` holds no `/repos/o/r/contents/index.json`.
- [ ] **Step 2:** `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/unread-replies.e2e.mjs` → the tests fail (no `.badge` in the list). Criteria 2, 6, 10 may already pass: expected.
- [ ] **Step 3: `panel/github.mjs`** — move `branchJson` out of `screen-chat.mjs` as `export async function branchJson(repo, path, cache)` (same body: raw accept, ETag kept as `{ etag, text }`, 304 → parse kept text, 404 → `null`, 401 → `sessionExpired()`, else throw `httpError`). `CHAT_BRANCH` comes from `chat.mjs`. In `screen-chat.mjs` every call becomes `branchJson(chat.repo, path, chat.etags)`.
- [ ] **Step 4: `panel/screen-chat.mjs`**
  - Replace `SEEN_KEY` uses by `seenKey(repo)`, the JSON read in `resetChat` by `readSeen(store.get(seenKey(chat.repo)))`, the local `isUnread` by `isUnread(c, chat.seen)` from `chat.mjs`.
  - `drawChatList`: `const n = unreadCount(chat.list, chat.seen)`; right after the tab badge is painted, `call('setUnread', chat.repo, n)`; the label uses `unreadLabel(n)`.
  - `resetChat`: instead of always hiding the tab badge, paint it from `call('unreadOf', chat.repo)` (number and label; `chat.badge` stays `null`, so nothing is announced), so tab and list agree from the first frame on a project switch.
  - Live answer finished while `gone()` and `saved`: write the « never seen » mark for **`repo`** (the project the message was sent from), in its own key: `const marks = readSeen(store.get(seenKey(repo))); if (!serverUnread({ id: conv.id, updated: conv.updated }, marks)) { marks[conv.id] = new Date(0).toISOString(); store.set(seenKey(repo), JSON.stringify(marks)); }` then `call('wakeDots')`.
  - `provide('chatServer', () => chat.server)`.
- [ ] **Step 5: `panel/screen-projects.mjs`**
  - `let unreads = new Map()` (full name → number), cleared in `onReset`.
  - `setUnread(repo, n)`: like `setDot` (no redraw when unchanged). `unreadOf(repo)`: `unreads.get(repo) || 0`.
  - `projectDotOf(repo)` becomes `projectStateOf(repo)` returning `{ dot, unread }`. After the dot is computed from `issues`: `const seen = readSeen(store.get(seenKey(repo)))`; `index = call('chatServer') && hasLiveMarks(seen) ? await branchJson(repo, 'index.json', indexTags) : null` inside its **own** `try/catch` (a failure gives `unread: undefined`, the dot is still returned; `indexTags` is a module `Map`, cleared in `onReset`); `unread = unreadCount(chatList(index, questionIssues(issues)), seen)`. When the issues read itself fails: `{ dot: undefined, unread: undefined }`; a rate limit still throws as today.
  - `refreshDots`: build both result maps from the same `found`, `unreads = nextDots(unreads, …)`, one `renderProjectList()` when either changed. The project opened meanwhile is still skipped for both.
  - `projectItems`: after `.pname`, when `unreads.get(name) > 0`: `el('span', { class: 'badge', role: 'img', 'aria-label': unreadLabel(n), title: unreadLabel(n) }, String(n))`, before the « ! » of #504.
  - `renderProjectList`: the arrow dot comes from `switchMark({ other, warn, unread: app.current ? othersUnread(unreads, app.current.repo.full_name) : false })`: class `` `pdot pdot-${kind}` ``, `role="img"`, `aria-label` and `title` = `label`; `null` hides it and removes the three attributes (today's two branches collapse into this one).
- [ ] **Step 6: `panel/style.css`** (next to `.pdot` / `.pwarn`, lines 686–694 and 808–809)
  - `.project-item .badge { flex: none; margin-left: auto; }` and `.project-item .badge + .pwarn { margin-left: 0; }` (`.pname` already has `min-width: 0` + ellipsis).
  - `.pdot-unread { background: var(--text); }` (ink: dark by day, light by night, like the badge; the `#switch-dot` ring `box-shadow: 0 0 0 2px var(--bg)` already separates it from the arrow).
- [ ] **Step 7:** `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/unread-replies.e2e.mjs` → PASS. Then the neighbours, one file per command, each with `timeout 300`: `e2e/agent-badge.e2e.mjs`, `e2e/project-list.e2e.mjs`, `e2e/dots-refresh.e2e.mjs`, `e2e/agent-etag.e2e.mjs`, `e2e/chat-switch.e2e.mjs`, `e2e/project-switch.e2e.mjs`, `e2e/runner-alert.e2e.mjs` → PASS.
- [ ] **Step 8:** commit `feat(panel): new answers count on every project of the list (#665)`.

### Task 3: DESIGN.md and full verification

**Files:**
- Modify: `DESIGN.md` (§7 Components, lines ~166–167; « Mises en page › Projet », line « Sur téléphone »)

- [ ] **Step 1:** in §7, add after « Point d'état » a component **« Nombre de nouvelles réponses »** (#665): ovale encre (fond encre, chiffre papier, mono, 18 px de haut, entièrement arrondi), le même sur l'onglet « Agent » et au bout de la ligne de chaque projet de la liste ; jamais bleu ni rouge, jamais « 0 » ; légende « 1 nouvelle réponse » / « N nouvelles réponses » ; le nom du projet est coupé par « … » avant lui ; il ne remplace pas le point d'état. Complete « Point d'état »: sur téléphone, quand aucun point rouge, bleu ni orange n'est sur la flèche, un point encre signale qu'un autre projet a une nouvelle réponse. Add the same half-sentence to « Liste des projets » and to the « Sur téléphone » line of the layout « Projet ».
- [ ] **Step 2:** `npm test` → PASS (includes `test/design-*.test.mjs`, `test/panel-imports.test.mjs`); `npm run lint` and `npm run typecheck` → PASS; `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:a11y` → PASS.
- [ ] **Step 3:** commit `docs(design): new answers count in the project list (#665)`.
