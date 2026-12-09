# Carte : « En attente de la n° … » et temps de la carte depuis la situation actuelle (#722) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (one `code` agent, tasks in order, TDD: failing test first in every task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** on the board, a card waiting for another request says « En attente de la n° 622 · titre » with a clickable number, and the « depuis … » at the top of every card counts from the moment the card entered its current situation (restart from zero at each « Reprise »).

**Architecture:** two pure additions, then wiring. `panel/eta.mjs` gets `situationStart()` and `estimate()` uses it for `since` (nothing else in `estimate()` changes: the bottom estimate line keeps its own computation). `panel/live.mjs` gets the new wording (`waitsParts`/`waitsText`) and `handedBackAt()` (the agent's last real message). `panel/screen-board.mjs` stores that time per card and draws the links. The agent's instruction in `agent/AGENT.md` takes the same wording.

**Tech Stack:** plain ES modules in `panel/`, `node --test` (`npm test`), Playwright e2e through `e2e/fixture.mjs` (`npm run test:e2e`), `npm run test:a11y`, `npm run lint`, `npm run typecheck`.

**Spec:** issue #722, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 722`); `docs/adr/0047-le-temps-de-la-carte-repart-de-zero-a-chaque-reprise.md`; `GLOSSARY.md` « Attente d'une autre demande », « Reprise », « Temps de la carte » (already written: use their words, do not rewrite them).

## Global Constraints

- Fixed labels (exact text, plain spaces): « En attente de la n° 622 · titre » (one request, title when known, else no « · titre »), « En attente des n° 622 et 630 », « En attente des n° 622, 630 et 641 » (no titles from two on). « Repart seule dès sa fusion » / « dès leur fusion », « Reprise imminente », « Construction à venir » : unchanged.
- No cumulative work time, no reminder of the past wait, no change to the estimate line (`.eta`), to lanes, colours or layout, nor to the « Prise en compte en cours… » card (« envoyé il y a … »), « Terminé », « Mise en production », « Idées à trier ».
- Never edit `.factory/` nor `.claude/skills/` (generated): the source of the agent's instructions is `agent/`.
- Tests: no fixed sleeps (`waitFor` / `waitForFunction`), no dependence on exact messages other than the labels above; times in e2e are asserted as ranges (minutes parsed from the text), never as one exact value.

## Decisions taken here

- **One rule for `since`** — `situationStart(item, events, now, marks)` returns a time in ms (or `null`):
  1. the card carries `factory:running`: start of the open `factory:running` interval (`labelIntervals`); none known (history too old): start of the current column stay, as today;
  2. column `checks`, `queued` or `release`: start of the column stay, as today (checks count from their start);
  3. any other card not running: the **latest** of: start of the column stay; end of the last closed `factory:running` interval; `marks.pausedAt`; and, only when the column is a `yours` one (`COLUMNS[..].yours`, which includes `blocked`), `marks.handedBackAt`. Values missing, not finite or after `now` are ignored; none left: `null` (no « depuis » shown, as today).
  This covers: resumption after any wait (1), queue exit (1), « À vous de jouer » (3, last agent message), wait for another request (3: the `factory:blocked` stay / the blocking message), « Prise en charge imminente » (3: column entry or end of the previous run), relaunch and plan-limit pause (3: `pausedAt`).
- **`handedBackAt(comments)`** (in `live.mjs`): `Date.parse(created_at)` of the last trusted (`!c.untrusted`) comment carrying `<!-- factory-agent -->` that is a real message — reuse the existing `notAMessage` (session note, phone alert and a bare estimate do not count); `null` when none.
- **`pausedAt`**: `readRelaunch(c.body)?.since`, passed only when the card shows a relaunch or plan-limit line (`relaunch || planLimit` in `card()`). First check in `scripts/lib/relaunch.mjs` / `scripts/relay/` that `since` is the moment the card was set aside; if it is not, leave `pausedAt` out and say so in the PR.
- **`estimate()`** gets a 6th parameter `marks = {}` and sets `since = Math.max(0, Math.round((now - start) / MIN))` from `situationStart`. `etaText` is untouched.
- **Link**: `https://github.com/<repo>/issues/<n>` (`app.current.repo.full_name`), `target="_blank" rel="noopener"`, class `wait-link`. One request: the link text is « n° 622 ». Several: each number alone is a link. The line keeps `class="doing waits"`; its `textContent` is exactly the fixed label.
- **Agent messages**: `agent/AGENT.md` (« Bloqué parce que tu attends la fusion d'une autre demande ») asks the blocking message to start with « En attente de la n° 12 » (« En attente des n° 12 et 15 », « n° 12, 15 et 18 ») and replaces « (le tableau affiche « Attend #12 ») » by the new label. Also grep `scripts/relay/launches.mjs` and `agent/stages/resume.md` for an owner-visible « Attend #… »: reword if found, else leave.
- **Not touched:** `scripts/lib/waits.mjs`, `panel/waits.mjs`, `panel/pending.mjs`, `stageMinutes`/`buildingMinutes`, CSS unless the link needs the existing link colour (then one rule in the panel stylesheet next to `.ticket-top .since`).

## Review Focus

- Label history too old to hold the `factory:running` event of a running card: « depuis » falls back to the stage stay, never `NaN` nor negative (Task 1 test).
- Agent quiet (#674): `drawBoard` strips `factory:running` while the interval is still open; rule 3 must then use the stay / last agent message, not the open run (Task 1 test).
- Comments not read yet on first draw: `handedBackAt` is `undefined`; « depuis » comes from the end of the last run, then settles without a card redraw loop (Task 3: `live.handed` change sets `previewsChanged` only when the value differs).
- A waited request whose title holds `<` or `&`: built with `el()` text nodes, never `innerHTML` (Task 2 e2e uses such a title).
- A PR card (`visual`, `acceptance`) moved by the factory without an agent message: the column entry wins over an older agent message (Task 1 test).

---

### Task 1: `situationStart` and `since` in `panel/eta.mjs`

**Files:** Modify `panel/eta.mjs`; Test `test/panel-eta.test.mjs` (reuse its `ev(n, event, label, minute)` helper and `T0`).

**Interfaces — Produces:** `export function situationStart(item, events, now, { handedBackAt = null, pausedAt = null } = {})` → ms | null ; `estimate(item, events, minutes, now, agent = null, marks = {})`.

- [ ] **Step 1: failing tests** (each asserts `estimate(...).since`, minutes after `T0`):
  - `'since restarts at each resumption'`: building 0, running 0–20, blocked 20–158, running from 159, now 209 → `since === 50`; and the same events give the same `nextLow/nextHigh/overrun` as before the change (estimate line untouched: compare with values computed on `main`, written as literals).
  - `'since of an agent that resumed after an answer'`: grilling 0, running 0–5, running from 297, now 300 → `3`.
  - `'since of a card waiting for the owner counts from the agent's last message'`: grilling 0, runs 0–5 and 280–289, `marks.handedBackAt = T0 + 290 min`, now 300 → `10`; without marks → `11` (end of the last run).
  - `'a column entry later than the agent's last message wins'`: acceptance labeled at 100, `handedBackAt` at 40, now 105 → `5`.
  - `'since out of the queue counts from the agent's start'`: queued 0–120, building 120, running 121, now 123 → `2`; while still queued, now 60 → `60`.
  - `'checks count from their start'`: checks labeled 50, a run ended at 52, now 60 → `10`.
  - `'a card waiting for another request counts from its wait'`: column `blocked`, building 0, running 0–20, blocked 20, now 158 → `138`.
  - `'a paused card counts from its pause'`: `marks.pausedAt = T0 + 30 min`, building 0, running 0–29, now 45 → `15`.
  - `'not started yet'`: building labeled 10, no run, now 14 → `4`.
  - `'running without a known run falls back to the stay'`: building 0, label `factory:running` on the item but no running event, now 15 → `15`; no event at all → `since === null`.
  - `'a quiet agent'`: running open from 0 in events but the item has no `factory:running` label, grilling 0, `handedBackAt` at 30, now 400 → `370`.
  - `'marks in the future or not finite are ignored'`: `handedBackAt: now + 1 h`, `pausedAt: NaN` → result as without marks.
- [ ] **Step 2:** `node --test test/panel-eta.test.mjs` → new tests FAIL.
- [ ] **Step 3:** implement per « One rule for `since` »; `estimate` only replaces the computation of `since`.
- [ ] **Step 4:** `node --test test/panel-eta.test.mjs` → PASS (existing tests unchanged). Commit.

### Task 2: wording, links and wiring on the board

**Files:** Modify `panel/live.mjs`, `panel/screen-board.mjs`; comments only in `panel/projects.mjs`, `panel/screen-projects.mjs` (« Attend #… » → « En attente de la n° … »); Test `test/panel-live.test.mjs`, `e2e/waits.e2e.mjs`, new `e2e/card-time.e2e.mjs`; rename the two test titles quoting « Attend #… » in `test/panel-projects.test.mjs:43` and `e2e/project-list.e2e.mjs:155`.

**Interfaces — Consumes:** Task 1. **Produces (live.mjs):**
- `waitsParts(waits, titles = new Map())` → array of strings and `{ number, text }` (a link), whose texts joined give the label;
- `waitsText(waits, titles)` → that joined label (kept, same signature);
- `handedBackAt(comments)` → ms | null.

- [ ] **Step 1: failing unit tests** in `test/panel-live.test.mjs` (replace the « Attend #12 » assertions):
  - `waitsText([622])` → `'En attente de la n° 622'`; with title map → `'En attente de la n° 622 · Ajouter un compte'`; `[622, 630]` (title known) → `'En attente des n° 622 et 630'`; `[622, 630, 641]` → `'En attente des n° 622, 630 et 641'`.
  - `waitsParts`: the link parts' numbers are `[622]`, `[622, 630]`, `[622, 630, 641]`; parts joined equal `waitsText`.
  - `handedBackAt`: last agent message's time; ignores a later owner comment, an `untrusted` one, the `factory-session` note, a `factory-notified` alert and a bare `factory-estimate` comment; a spec comment carrying an estimate counts; `[]`/`undefined` → `null`.
- [ ] **Step 2:** run → FAIL. Implement the three functions. Run → PASS.
- [ ] **Step 3: failing e2e tests** (fixture: `withPanel({ issues, comments, events })`; events are `{ event, label: { name }, issue: { number }, created_at }`, built with a local `ago(minutes)` helper; card times read with a local `minutes(text)` that parses « depuis N min »; wait with `locator.waitFor()` / `page.waitForFunction`).
  In `e2e/waits.e2e.mjs` (rewrite the first test, keep the second):
  1. `'une carte qui attend une autre demande est dans « En file d\'attente » et affiche « En attente de la n° 12 · titre », « Construction à venir » et « Repart seule dès sa fusion »'` — issue 12 open with title `Comptes <b> & rôles`; `.waits` text is exactly `En attente de la n° 12 · Comptes <b> & rôles`; `.step-name` ends with `Construction à venir`; `.eta` matches `Repart seule dès sa fusion`; lane queued, not yours, no « Bloqué »; `factory:blocked` labeled 138 min ago → `.since` matches `/^depuis 2 h/`.
  2. `'un clic sur le numéro ouvre la demande attendue dans un nouvel onglet'` — `Promise.all([page.waitForEvent('popup'), link.click()])`, popup URL ends with `/o/r/issues/12` (do not wait for its load); the link has `rel` containing `noopener`.
  7. `'une carte qui attend plusieurs demandes affiche « En attente des n° 12 et 15 », chaque numéro cliquable'` — exact text, two `.wait-link` with hrefs `/issues/12` and `/issues/15`, `.eta` matches `dès leur fusion`; with `[12, 15, 18]`: `En attente des n° 12, 15 et 18`.
  In `e2e/card-time.e2e.mjs`:
  3. `'après la fusion de la demande attendue, la carte passe dans « Les agents travaillent » et son « depuis » repart de zéro'` — building+running 190 min ago, run ended and blocked 170 min ago, blocked removed and running again 1 min ago; card in `section.lane-working`, `minutes(.since) < 10`, `.eta` still present.
  4. `'quand l\'agent reprend après votre réponse, la carte affiche quelques minutes, pas le temps total passé à l\'étape'` — grilling 300 min ago, runs closed, running again 2 min ago → `< 10`.
  5. `'une carte dans « À vous de jouer » compte depuis que l\'agent vous a rendu la main'` — grilling 300 min ago, last agent question `created_at` 10 min ago → card in `section.lane-yours`, `minutes(.since)` between 9 and 15.
  6. `'une carte qui sort de la file d\'attente compte depuis le démarrage de l\'agent'` — queued 120 min ago to 2 min ago, building and running 2 min ago → `< 10`.
  Also one assertion in `e2e/yours-cards.e2e.mjs` stays green: the « Prise en compte en cours… » card still says « envoyé … » (existing tests, unchanged).
- [ ] **Step 4:** `node --test e2e/waits.e2e.mjs e2e/card-time.e2e.mjs` → FAIL.
- [ ] **Step 5: wire `panel/screen-board.mjs`:**
  - add `handed: new Map()` to `live`, `BOARD_KEYS` and `blankBoard()` (lines 21–26);
  - in the comments loop (next to `live.alive`): `handedBackAt(thread)`; store and set `previewsChanged` only when it differs;
  - `card()`: `estimate(c, live.events, typical, now, plan, { handedBackAt: live.handed.get(c.number), pausedAt })` (see « pausedAt »);
  - the `.waits` line: map `waitsParts(c.waits, requestTitles())` to text nodes and `el('a', { class: 'wait-link', href, target: '_blank', rel: 'noopener' }, text)`.
- [ ] **Step 6:** `npm test && npm run test:e2e && npm run test:a11y && npm run lint && npm run typecheck` → all PASS (the link must pass the a11y suite: visible focus, contrast). Commit.

### Task 3: agent wording and docs

**Files:** Modify `agent/AGENT.md` (lines 256–261), `DESIGN.md`; Test `test/waits.test.mjs`.

- [ ] **Step 1: failing test** `'the agent announces a wait with the board's words'`: `agent/AGENT.md` contains `En attente de la n° 12` and `En attente des n° 12 et 15`, still contains `<!-- factory-waits-for #12 -->`, and no longer contains `Attend #12`.
- [ ] **Step 2:** run → FAIL; edit `agent/AGENT.md` per « Agent messages » (the invisible line and the rest of the paragraph are unchanged). Run → PASS. Do not regenerate or edit `.factory/AGENT.md`.
- [ ] **Step 3: docs.** `DESIGN.md`, cards section (next to the « Prise en compte en cours… » entry, ~line 193): one entry for « Temps de la carte » (what « depuis … » counts, per situation) and one for the line « En attente de la n° … » (link, several requests). `PRODUCT.md`, `GLOSSARY.md`, ADR 0047: no change.
- [ ] **Step 4:** `npm test` → PASS. Commit.

## Self-check before the PR

Spec « Comment vérifier » 1–7 ↔ e2e tests 1, 2, 3, 4, 5, 6, 7 above; rules « contrôles », « pas encore démarré », « pause du forfait », « lancement retenté » ↔ Task 1 unit tests; agent wording ↔ Task 3.
