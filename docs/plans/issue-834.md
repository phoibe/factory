# Issue #834: « Pile des contrôles », the dev server's line, seen and reordered from the panel

> **For agentic workers:** use superpowers:executing-plans or subagent-driven-development. Steps are `- [ ]`.

**Goal:** a « Contrôles » button in `#nav` opens « Pile des contrôles », a page shared by all projects: the pass that holds
the dev server, then the waiting passes in serving order. The owner can drag a row, or press « Passer en tête », to change that order.
**Architecture:** the panel writes `turn-order.json` (`{ "order": [passKey…], "at": iso }`) on the factory's public branch
`factory-runners`. `agent/scripts/machine-turn.mjs` reads it while it waits, keeps a shared copy in the state folder and puts the
listed passes first. passKey = first 24 hex of sha256(`${repo lowercase}|${runId}|${attempt||1}`): a hash, never a name.
**Tech:** Node 22 `node:` modules only in machine-turn.mjs (it is copied alone into the projects), browser ES modules in the panel, Playwright e2e.
**Spec:** issue #834 (validated mock), GLOSSARY « Pile des contrôles » (already on main).
**Order:** tasks 1 → 6. Write the test first and commit after each task. Run tests only with `npm test` or `node --test <pattern>`, never a bare `node --test`.

## Global constraints (CLAUDE.md « Pièges connus »)
- No project name in any file, test title, commit or in `turn-order.json`. Use passKeys and `o/r`, `o/nord`, « Atlas Nord » as in the e2e tests.
- Any GitHub list read with a single page carries `// one page: <reason>`. The token goes only through `api()` of panel/github.mjs.
- Each `await` in the panel: keep `session = app.token` (and the project) in variables before it and check them again after it (test/panel-after-await).
- Each `let`/`Map`/`Set` at module level in `panel/pile.mjs` / `panel/screen-pile.mjs` is emptied in `onReset` (test/panel-session).
- The phone layout works from 320 to 390 px: no sideways scroll, no cut text (a cut title carries `data-may-cut`).
- Nothing in the turn may turn a check red or block it: any failure while reading the order keeps the cached order, or the arrival order.

## Review focus (each gets a test in its task)
1. A pass superseded by a newer run of the same suite (#792): the newer run's passKey is not in `order`. It must keep the older run's place (Task 1).
2. The order file is missing, has invalid JSON, `order` is not an array, or GitHub answers 304/404/500/times out: arrival order or the cached order, never an exception (Task 1).
3. A ticket that arrives after the write goes behind every listed ticket, even if it is older than an old `at` (Task 1).
4. The owner moves a row while a refresh redraws the page, or logs out or changes project during the PUT: no write lands for the wrong session (Task 4).
5. A 409 on the PUT: read the sha again and try once more. A second failure rolls back with a toast (Task 4).

### Task 1: the order in `agent/scripts/machine-turn.mjs`
**Files:** modify `agent/scripts/machine-turn.mjs`, test in `test/machine-turn.test.mjs`.
**Produces:** `export const ORDER_BASE = -1e15`; `export function passKey(env) -> string|null`; `export function withOrder(tickets, order) -> tickets`;
`export async function readOrder(state, { fetch, now, token, url }) -> string[]`; ticket field `pass`.
- [ ] Tests: `withOrder` gives a ticket whose `pass` is at index i the `rank: ORDER_BASE + i`. Others keep their rank or `at`. An unlisted ticket
  with the same `key` as a listed ticket gets that ticket's rank, so `nextInLine` still picks the newest of the suite (focus 1).
  The original array is not changed. `order` null or not an array means no change. `nextInLine(withOrder(...))` serves the listed passes first, then arrival order (focus 3).
  `passKey` equals sha256(`o/r|42|1`).slice(0, 24) for `GITHUB_REPOSITORY=O/R`; `GITHUB_RUN_ATTEMPT` missing means 1; no run id means null.
- [ ] Tests for `readOrder` with an injected `fetch` and a tmp state folder: a 200 writes `order.json` (mode 0644, through a hidden tmp file and a rename) with
  `{ order, etag, checkedAt }`. A second call within 30 s (with a token) or 120 s (without) makes no fetch. A 304 keeps the order and moves `checkedAt`.
  Sends `If-None-Match`, `Accept: application/vnd.github.raw`, and `Authorization: Bearer` only when there is a token.
  A 401/403 with the token is tried again once without it. 404/500/throw/invalid JSON returns the cached order, or `[]` (focus 2).
- [ ] Implement. URL `https://api.github.com/repos/phoibe/factory/contents/turn-order.json?ref=factory-runners`, which tests may override with
  env `FACTORY_MACHINE_ORDER_URL`; `AbortSignal.timeout(5000)`. `reserve` stores `pass: passKey(process.env)` in every ticket. The wait loop does
  `line = withOrder(tickets(p), await readOrder(...))` before `nextInLine` only (supersede and `inheritedRank` keep the raw tickets). `status`
  sorts `withOrder(...)` with the cached order and no fetch. The holder is never touched, and the token is never printed.
- [ ] `node --test test/machine-turn.test.mjs test/machine-contract.test.mjs test/branch-suites-contract.test.mjs test/lost-turn.test.mjs`
- [ ] Commit.

### Task 2: the docs (relay.yml unchanged)
> Built differently: the relay's turn steps get no token (test « the reservation gets no token » stays). Without a token the order is read at most every 2 min, shared by all waiting jobs through the state folder; the template of the branch suites already passes its token (every 30 s). The order is only read when two passes or more wait.

#### (original) the token for the two relay turn steps and the docs
**Files:** `.github/workflows/relay.yml` (steps at ~506 and ~628), `test/relay-workflow.test.mjs:102-107`, `docs/serveur-de-dev.md:473-520`.
- [ ] Change the test « the reservation gets no token »: the `reserve` steps of `checks` and of the full suite carry exactly
  `GITHUB_TOKEN: ${{ github.token }}` in their `env`. `release` still has none, and neither step uses `GH_TOKEN` or `secrets.`. A test asserts `holderEnv` drops `GITHUB_TOKEN`
  (already true; pin it if not pinned). Then edit relay.yml. The jobs' permissions stay read-only (`contents: read`). The step runs no project code.
- [ ] Docs: `turn-order.json` (who writes it, its shape, passKey). `order.json` in the state folder, refreshed every 30 s (with a token) or 120 s (without). The rule: a move applies only to the next pass to start.
- [ ] `node --test test/relay-*.test.mjs test/workflow-pins.test.mjs test/branch-suites-doc.test.mjs`, then commit.

### Task 3: pure panel part: `panel/turn.mjs` + new `panel/pile.mjs`
**Files:** modify `panel/turn.mjs`. Create `panel/pile.mjs`. Tests in `test/panel-turn.test.mjs` and new `test/panel-pile.test.mjs`.
**Produces:** `turnOf` → `{ …, kind: 'pr'|'branch'|'deploy', runId, attempt }` (`deploy` when the step name is `Machine turn (suite complète)`, attempt
`run.run_attempt || 1`); `passKeyOf(fullName, runId, attempt) -> Promise<string>` (crypto.subtle, same value as Task 1: pin it with a vector shared by both tests);
`buildPile(entries, order, now) -> { holder, waiting: [{ …entry, rank, waitText }] }` (entries: `{ project, number, title, kind, pass, since, state }`;
waiting sorted by index in `order` (listed first), then `since`); `kindLabel(kind)` « contrôles » / « suite de branche » / « suite complète »;
`sinceText(since, now)` « depuis X min », `waitingText` « attend depuis X min » (`humanMinutes`); `moved(waiting, from, to) -> passKey[]`, `toHead(waiting, i)`.
- [ ] Tests first (the board's existing `kind: 'branch'` behaviour unchanged), then the code. `node --test test/panel-turn.test.mjs test/panel-pile.test.mjs`. Commit.

### Task 4: the screen `panel/screen-pile.mjs`
**Files:** create `panel/screen-pile.mjs`; modify `panel/index.html` (`<button id="pile-open" data-menu class="ghost" type="button"
aria-pressed="false">Contrôles</button>` before `#general-open`; `<section id="pile-view" aria-labelledby="pile-title" hidden>` after `#usage-view`),
`panel/style.css:832` (`:not(#general-view, #usage-view, #pile-view)`), `panel/screen-general.mjs` and `panel/screen-usage.mjs` (open calls
`call('closePile')`), `panel/app.mjs` (import `./screen-pile.mjs` right after `./screen-usage.mjs`), `test/panel-screens.test.mjs` (ORDER and
screens list). Move `turnsOf`/`onServerQueue` from panel/screen-board.mjs into a shared non-screen module (screens never import screens), e.g. `panel/turns-read.mjs`.
- [ ] `provide('openPile')` and `provide('closePile')`, which works like openGeneral (focus `#pile-title`, `aria-pressed`, back to `from` on close). Close it on
  `onView`/`onReset`. Gather the turns across `app.projects` whose status entry `onServerQueue` (status from `call('machineStatus')`, else
  `readRunnersFile(api,'status.json')`). Titles come from `/repos/<full>/pulls/<n>` (cache Map, emptied in `onReset`), « Suite de la branche <b> », or « Suite complète avant mise en ligne ».
  Read `turn-order.json` with `readRunnersFile`. Refresh every 30 s while open (timer cleared on close and reset).
- [ ] Rows: handle `⠿` (button, `aria-label` « Déplacer », pointer events + ArrowUp/ArrowDown), number, title (`data-may-cut`), project · #n, kind
  chip, « attend depuis X min », « Passer en tête » (shown on hover/focus with `@media (hover:hover)`, always shown on touch). The green banner « En cours ». Footnote.
  Empty: « Aucun contrôle n'attend la machine. ». Server in GitHub fallback (no project on the queue): « Le serveur de dev ne fait pas de contrôles pour l'instant : ils passent sur les machines GitHub. »
- [ ] Move: redraw at once, then `ensureRunnersBranch` + PUT `turn-order.json` (`branch: 'factory-runners'`, message `chore(factory): checks order
  from the panel`) with every waiting passKey in the new order. On 409, read the sha again and try once more. On failure, roll back with the toast « L'ordre n'a pas pu être
  enregistré. ». After each await, check `session === app.token` (focus 4, 5).
- [ ] `npm test -- test/panel-*.test.mjs test/phone-widths.test.mjs`. Commit.

### Task 5: e2e
**Files:** create `e2e/pile.e2e.mjs` (model `e2e/machine-turn.e2e.mjs`, `withPanel({ repos: ['o/r','o/nord'], actions, factoryFiles })`);
add `{ name: 'Pile des contrôles', files: ['screen-pile.mjs'], open: … }` to SCREENS in `e2e/phone-widths.e2e.mjs`.
- [ ] Tests: the holder of o/nord in the banner, then two waiting passes of o/r and o/nord in the right order. « Passer en tête » on the second → one PUT to
  `/repos/phoibe/factory/contents/turn-order.json` whose decoded `order` is [second, first]. A 409 then 200 still writes once. A 500 rolls back with
  the toast. The keyboard ArrowUp on a handle does the same move. Phone: `Contrôles` is in « Plus ».
- [ ] Run the e2e and phone-widths journeys the way `package.json` runs e2e (`npm test` if they are included), then commit.

### Task 6: docs, size, PR
- [ ] `DESIGN.md` « Mises en page »: a section « Pile des contrôles (page à part) » (layout, banner, rows, handle, phone, screens concerned).
  GLOSSARY unchanged. No CHANGELOG or `changelog.d` in this repository (AGENT.md « Entrée du CHANGELOG »): no entry.
- [ ] `node scripts/engine-size.mjs --base origin/main` → PR section « Ajouts / retraits / effet sur la durée » (effect: none on a
  traversal; one fetch every 30 s or more while a pass waits). The ceiling moves only with `--write` and the owner's « ok »: the PR carries `<!-- factory-engine-grows -->`.
- [ ] `npm test` green. Commit.
