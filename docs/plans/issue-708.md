# La chasse aux erreurs répétées se lance seule toutes les 50 demandes livrées (#708) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (large request: one `code` agent per task, parallel where marked; TDD: failing test first, every task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every delivered feature or bug keeps a short « note de fin de demande »; every 50 of them the factory opens by itself a « Chasse aux erreurs répétées » card on the project's board, which protects repeated errors, cleans the « Pièges connus » and sends factory-caused errors upstream as ideas; the review générale keeps doing the same hunt.

**Architecture:** the note is one file per request in the project (`docs/notes/<issue>.md`), written by the agent in the commits it already makes. The hunt is a new card kind (`factory:hunt`, stage `hunt`) that reuses the whole « Chasse aux erreurs répétées » section of `agent/stages/audit.md`; `agent/stages/hunt.md` is only its thin wrapper (branch, PR, or « nothing found »). The relay's tick counts deliveries in a state ref and opens the card like `ensureStackSheet` does: created, then handed to `handle` as an `opened` event, so it starts in building or queues for a free place.

**Tech Stack:** Node ESM without dependency, `node --test` (`npm test`), Playwright journeys (`npm run test:e2e`).

**Spec:** issue #708, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 708`); `docs/adr/0044-la-chasse-aux-erreurs-repetees-se-lance-seule-toutes-les-50-demandes-livrees.md`, `docs/adr/0021-…`; `GLOSSARY.md` « Chasse aux erreurs répétées », « Note de fin de demande », « Pièges connus », « Consigne seulement ».

## Decisions taken here

- **Where the note lives:** `docs/notes/<issue number>.md`, committed in the request's own PR. Why a file and not an invisible comment: the hunt reads 50+ notes with one local `cat` (zero API call, no `thread.mjs` round per request), it works in every project whatever its stack, one file per request never conflicts between parallel PRs, and `docs/` is already « not source » for the fast lane (`NOT_SOURCE` in `agent/scripts/fabrication.mjs`). Not in `.factory/` (generated, « never edit »).
- **When it is written:** created by `build` / `bugfix` just before the PR opens (review rounds, what the reviewer had fixed); completed, in the commit they already push, by `fix-checks` (the check that was red), `visual-fix` and `acceptance-fix` (the owner's remark, one line). A run that pushes nothing writes nothing. Never a message to the owner about it, never a rule in it.
- **Note format** (French, plain, at most ~10 lines): title `# Note de fin de demande #<n>`, then only the lines that apply: `- Relecture : <N> tour(s). Corrigé à sa demande : …`, `- Contrôle resté rouge : <nom> — <cause>`, `- Remarque du propriétaire (captures|recette) : …`. Nothing stuck: the single line `- Rien à signaler.`
- **Reminder, not a lock:** `journal-check.mjs` reminds a `build` or `bugfix` run whose branch has no `docs/notes/<issue>.md` (same mechanism as `specReminder`); the gate does not refuse the PR for it.
- **Card kind:** label `factory:hunt` (`L.hunt`), stage `hunt`, title « Chasse aux erreurs répétées », labels `[factory:hunt, factory:kept]`, branch `claude/issue-<n>-hunt`. It behaves everywhere like `factory:audit` (no questions, no spec, never auto-picked, PR goes through checks and recette so the owner can refuse the cleanup).
- **Counter:** state ref `hunt` (`gh.getState/setState`) = `{ count: number, last: ISO string }`. `last` = merge time of the newest PR already looked at. Each tick, the merged PRs of the list `heal` already reads (`listClosedPulls`, 30 newest) with `merged_at > last`, head `claude/issue-<n>-…` in the same repo, whose issue carries `factory:feature` or `factory:bug` and none of `factory:audit`, `factory:ui-polish`, `factory:stack`, `factory:hunt`, `factory:project`, add 1 each (one `getIssue` per new delivery, once). A closed-unmerged PR never counts (abandoned).
- **First run (no state):** counted once from history: closed issues labelled `factory:feature` or `factory:bug` (two paginated lists, deduplicated), `state_reason === 'completed'`, no close-reason label (`CLOSE_REASONS`), closed after the latest closed `factory:hunt` issue if any. Past reviews générales are not looked at for this first count (an existing project may get its first hunt a little early: accepted; the factory itself, never hunted, gets its card at once).
- **Restart:** while an issue labelled `factory:hunt` or `factory:audit` is open, no card is opened and the counter is held at `{ count: 0, last: newest merge seen }`. So it restarts after each hunt and after each review générale, with no other event to watch.
- **Opening the card** (`count >= 50`, constant `HUNT_EVERY = 50`, no setting): not while `planPause()` is active, not while a `factory:project` issue is open, not before the project's synced instructions have `.factory/stages/hunt.md`. The counter is left untouched then: the card opens at a later tick.
- **Nothing found, nothing to clean:** no branch pushed, no PR; one sentence on the card, then `factory:close` without reason label (as `ui-polish.md` already does).
- **Upstream ideas:** issue in the payload's `factory` repo, labels `factory:feature` only, body starting with `<!-- factory-agent -->` then `<!-- factory-hunt-idea -->`. Before opening: list that repo's issues carrying the marker, open and closed (`gh api --paginate "repos/<factory>/issues?labels=factory:feature&state=all&per_page=100" --jq '.[] | select(.body // "" | contains("<!-- factory-hunt-idea -->")) | "#\(.number) \(.state) \(.state_reason) \(.title)"'`): the same error already there, open or closed, means none is opened (a closed `not_planned` one was refused). GitHub refuses the creation: listed in the summary, the run goes on.
- **Not needed:** `.github/workflows/factory.yml` and `panel/trigger.mjs` (`WAKE_LABELS`): nobody sets `factory:hunt` by hand, the relay starts the card itself.

## Global Constraints

- Edit `agent/` for instructions. Never `.factory/` nor `.claude/skills/` (the sync regenerates them after merge).
- Dependency-free JS. Code, comments and commits in English; texts for the owner and the agent in French (« vous » to the owner, « tu » to the agent). Words of `GLOSSARY.md` only: « chasse aux erreurs répétées », « note de fin de demande », « Pièges connus ».
- Exact values: 50 delivered requests; at most 5 protected errors per hunt; an error counts from 2 occurrences; PR summary's first section is titled « Erreurs répétées ».
- Out of scope: metrics (slice 2), security pass (slice 3, in the hunt and in the review générale alike), #705/#706, a setting for 50.
- No existing test or check is weakened; assertions of `test/error-hunt.test.mjs` change only where the spec changes the rule (listed in Task 2).
- No ADR, GLOSSARY, STACK or README change: ADR 0044 and the glossary entries were written by #710; no new dependency.

## Review Focus

1. A PR merged long ago that comes back in the « recently updated » list (a late comment) is not counted twice (Task 4).
2. A hunt card closed with nothing found, or abandoned, still restarts the counter and never leaves the project without future hunts (Task 4).
3. The card is created but GitHub's answer is lost: the next tick sees the open card and opens no second one (Task 4).
4. Count reaches 50 during a plan-limit pause or an open review générale: no card then, and one card only once it is over (Task 4).
5. A `fix-checks` / `acceptance-fix` run on a request built before this ships (no note file yet) creates the file instead of failing (Task 1).

---

### Task 1: note de fin de demande — parallélisable

**Files:**
- Modify: `agent/AGENT.md` (new bullet « **Note de fin de demande** » in « Code et Git », next to « Entrée du CHANGELOG »)
- Modify: `agent/stages/build.md` (step 7, before the journal check), `agent/stages/bugfix.md` (step 3), `agent/stages/fix-checks.md` (step 2), `agent/stages/visual-fix.md` (step 3), `agent/stages/acceptance-fix.md` (step 3): one sentence each pointing to « Note de fin de demande » in AGENT.md
- Modify: `agent/scripts/journal-check.mjs`
- Test: `test/end-note-rule.test.mjs` (new), `test/journal-check.test.mjs`

**Interfaces (Produces):**
- `noteReminder(files: string[], { stage, current }, readFile): string | null` exported from `journal-check.mjs`; `report()` appends it like `specReminder`. Returned text: ``note de fin de demande : écris `docs/notes/<n>.md` (« Note de fin de demande » dans AGENT.md)``.

- [ ] **Step 1: failing tests.** `test/end-note-rule.test.mjs` (model: `test/changelog-entry-rule.test.mjs`): the AGENT.md bullet contains `` `docs/notes/<numéro de l'issue>.md` ``, `Relecture :`, `Contrôle resté rouge :`, `Remarque du propriétaire`, `Rien à signaler.`, `ne pose aucune règle`, `aucun message au propriétaire`, `crée-le s'il manque` (Review Focus 5), `jamais pour une review générale, une amélioration UI, une fiche stack ni une chasse`; each of the five stage files matches `/« Note de fin de demande »/`. In `test/journal-check.test.mjs`: `noteReminder` is `null` for stage `build` with `docs/notes/12.md` among the files (run issue 12), a string naming `docs/notes/12.md` without it or when the file is deleted on the branch (`readFile` returns `null`), and `null` for stages `audit`, `ui-polish`, `hunt`, `fix-checks`; `report()` lists it.
- [ ] **Step 2:** `node --test test/end-note-rule.test.mjs test/journal-check.test.mjs` → FAIL.
- [ ] **Step 3:** write the bullet (format and moments of « Decisions taken here ») and the five pointers; implement `noteReminder` (stages `build` and `bugfix` only; issue number from the latest `run` entry of `current`, as `specReminder`).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** commit `feat: each delivered request keeps an end note (#708)`.

### Task 2: the hunt stage and the shared hunt rules — séquentielle (après la tâche 1 : même fichier `agent/AGENT.md`)

**Files:**
- Create: `agent/stages/hunt.md`
- Modify: `agent/stages/audit.md` (section « Chasse aux erreurs répétées », points 1, 2, 3, 7, 8, 9)
- Modify: `agent/AGENT.md` (« Fermer de toi-même » : add « ni une chasse `factory:hunt`, sauf le cas prévu par `stages/hunt.md` »)
- Test: `test/error-hunt.test.mjs`

- [ ] **Step 1: failing tests** in `test/error-hunt.test.mjs` (same style: whitespace-flattened text, `includes`).
  - `hunt.md`: `` `claude/issue-<n>-hunt` ``; points to « Chasse aux erreurs répétées » of `` `.factory/stages/audit.md` ``; `Pas de passe design`, `pas de relecture de tout le code`; an estimate with marker `factory-estimate`; local checks then `journal-check.mjs`; PR summary `commence par la section « Erreurs répétées »`, `Closes #<n>`, then `factory:checks`; nothing found: `aucune PR`, one sentence, `` `factory:close` `` `(sans label de raison)`; ends with the `factory:running` closing line of the other stages.
  - `audit.md` hunt section, new strings: `` `docs/notes/<n>.md` `` read first and `sans note` → history as today (point 2 kept for those); previous hunt = newest PR whose branch is exactly `claude/issue-<n>-review` (issue `factory:audit`) **or** `claude/issue-<n>-hunt` (issue `factory:hunt`); `Une note ne pose aucune règle`; point 7 adds `fusionne les règles qui se contredisent ou font doublon`, keeps `dans un commit à part`, adds `que le propriétaire peut refuser` and `à chaque chasse` (replacing « à chaque review générale »); point 8 replaced: `ouvre une idée dans la factory` with `<!-- factory-hunt-idea -->`, `sans `factory:kept``, `avec les liens des cas`, `jamais deux fois pour la même erreur`, `jamais une idée déjà refusée`, the `gh api --paginate "repos/<factory>/issues?labels=factory:feature&state=all&per_page=100"` listing, and the kept sentence « Sauf pour la factory elle-même (`repo` et `factory` du payload sont le même dépôt) : corrige alors la source dans `agent/` ou `scripts/`, jamais `.factory/`. »; point 9 lists `ce que l'entretien a retiré, remis ou fusionné` and `les idées ouvertes dans la factory`.
  - Updated assertions: remove `'review générale de la factory elle-même'` from the first list; `'« à traiter à la prochaine review »'` becomes `'« à traiter à la prochaine chasse »'`. Every other existing assertion stays.
  - `audit.md` steps 1 bis, 3 quater and 6 are unchanged (the review générale still runs the hunt, same section): keep their tests.
- [ ] **Step 2:** `node --test test/error-hunt.test.mjs` → FAIL.
- [ ] **Step 3:** write `hunt.md` (about 25 lines) and edit the section. `test/sync.test.mjs` copies every file of `agent/stages/`: if it lists stage files by name, add `hunt.md`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** commit `feat: the repeated-error hunt reads end notes, cleans the list and sends ideas upstream (#708)`.

### Task 3: the `factory:hunt` card kind in the relay and the agent tools — parallélisable

**Files:**
- Modify: `scripts/lib/labels.mjs` (`L.hunt = 'factory:hunt'`; `LABEL_DEFS` line, colour `1d76db`, « Chasse aux erreurs répétées : lancée seule toutes les 50 demandes livrées »; `buildStage` → `'hunt'`)
- Modify: `scripts/lib/decide.mjs` (the three lists holding `L.audit`), `scripts/relay/launches.mjs` (`SKIP` of `autoPick`), `scripts/relay/takeover.mjs` (`KINDS`), `scripts/lib/run-title.mjs` (`hunt: 'Chasse aux erreurs répétées'`)
- Modify: `agent/scripts/fabrication.mjs` (`STAGE_NAMES.hunt`; the « Pas de journal de construction » stage list), `agent/scripts/usage.mjs` (`pilotKind('hunt') === 'audit'`)
- Test: `test/labels-setup.test.mjs`, `test/decide.test.mjs`, `test/run-title.test.mjs`, `test/fabrication.test.mjs`, `test/usage.test.mjs`

**Interfaces (Produces):** `L.hunt`; `buildStage([L.hunt, …]) === 'hunt'`. `expectations('hunt', …)` stays `[]` and `hunt` stays out of `GATED` (no skill is mandatory in a hunt).

- [ ] **Step 1: failing tests.** `labels-setup`: `L.hunt`, its `LABEL_DEFS` entry, `buildStage([L.hunt, L.queued]) === 'hunt'`. `decide` (model: the stack sheet test, line ~379): an `opened` issue labelled `factory:hunt` → `fire` stage `hunt` adding `factory:building`; with `inFlight >= maxParallel` → `queue`; a comment on it while building → `feedback`. `run-title`, `fabrication` (`summarize` names the run « Chasse aux erreurs répétées », no « Pas de journal » note for a `hunt` run), `usage` (`pilotKind`).
- [ ] **Step 2:** run those five files → FAIL. **Step 3:** implement. **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** commit `feat: factory:hunt card kind (#708)`.

### Task 4: the relay opens the hunt card every 50 deliveries — séquentielle (après la tâche 3)

**Files:**
- Create: `scripts/lib/hunt.mjs` (pure), `scripts/relay/hunt.mjs` (`huntPart(ctx)`)
- Modify: `scripts/relay.mjs` (add `huntPart` to the parts list), `scripts/relay/watch.mjs` (`heal`: `await ensureHunt(closed).catch((e) => log(`hunt: ${e.message}`))` right after `ensureStackSheet`)
- Test: `test/hunt.test.mjs` (new), `test/relay-hunt.test.mjs` (new; fake `gh` as in the stack sheet tests of `test/relay.test.mjs` ~2541)

**Interfaces:**
- Consumes: `L.hunt` (Task 3); `ctx.planPause`, `ctx.handle`, `ctx.liveLabels`, `gh.getState/setState/createIssue/listIssues/getIssue/paginate/getContent`.
- Produces, in `scripts/lib/hunt.mjs`:
  - `HUNT_EVERY = 50`
  - `isDelivery(labels: string[]): boolean` — feature or bug, none of audit / ui-polish / stack / hunt / project.
  - `huntStep(state: {count, last} , { merged: {mergedAt: string, delivery: boolean}[], busy: boolean }): { state: {count, last}, due: boolean, changed: boolean }` — ignores `mergedAt <= state.last`; `busy` (a hunt or review générale is open) gives `count: 0`; `last` becomes the newest `mergedAt` seen; `due = !busy && count >= HUNT_EVERY`.
  - `countHistory(issues: object[], since: string | null): number` — the « First run » rule.
- Produces, in `scripts/relay/hunt.mjs`: `ensureHunt(closed: object[]): Promise<void>` (flow of « Decisions taken here »; card body = `AGENT_MARKER` + two plain French sentences: what the hunt is, and that its summary lists what it protected and cleaned). After `createIssue`: `setState('hunt', { count: 0, last })`, then `handle({ kind: 'issue', event: 'issues', action: 'opened', number, labels, fromOwner: true, fromAgent: false, openedRecently: false })`.

- [ ] **Step 1: failing tests.**
  - `test/hunt.test.mjs`: `isDelivery` truth table; `huntStep` — 49 → not due, 50 → due; a merge with `mergedAt` equal or older than `last` adds nothing (Review Focus 1); `delivery: false` adds nothing; `busy` resets to 0 and moves `last`; nothing new → `changed: false`; `countHistory` skips `not_planned`, close-reason labels, pull requests, issues closed before `since`, and counts once an issue carrying both labels.
  - `test/relay-hunt.test.mjs`: (a) state `{count: 49}` + one newly merged feature PR → one issue « Chasse aux erreurs répétées » with `[factory:hunt, factory:kept]`, started (`factory:building`, stage `hunt` launched), state back to 0; (b) same with the factory full → card `factory:queued`; (c) no state and 60 completed feature/bug issues → card opened on the first tick; (d) an open `factory:audit` issue → no card, state written `count: 0` (Review Focus 4); (e) `planPause` active → no card and the count kept; pause over at the next tick → exactly one card (Review Focus 4); (f) an open `factory:hunt` card → no second card (Review Focus 3), and once it is closed without PR the count restarts from 0 (Review Focus 2); (g) merged `factory:audit` / `factory:ui-polish` / `factory:stack` PRs and a closed-unmerged feature PR do not count; (h) no `.factory/stages/hunt.md` in the project → no card, count kept; (i) a `getState` failure logs and opens nothing.
- [ ] **Step 2:** `node --test test/hunt.test.mjs test/relay-hunt.test.mjs` → FAIL.
- [ ] **Step 3:** implement both files and the two wirings. Order inside `ensureHunt`, cheapest first: state, open-list check (already cached), new merges, then only when due: pause, framing, stage file.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** commit `feat: the relay opens a repeated-error hunt every 50 delivered requests (#708)`.

### Task 5: the board shows the hunt card — parallélisable

**Files:**
- Modify: `panel/screen-board.mjs` (card kind: `factory:hunt` → « Chasse aux erreurs répétées »), `panel/eta.mjs` and `panel/live.mjs` (`factory:hunt` joins the « no questions, no spec » lists), `panel/consumption.mjs` (pilot kind name → « review générale, amélioration UI et chasse aux erreurs répétées »)
- Test: `test/panel-eta.test.mjs`, `test/panel-live.test.mjs`, `test/panel-consumption.test.mjs`; journey `e2e/hunt-card.e2e.mjs` (new, model: `e2e/stack.e2e.mjs`)

- [ ] **Step 1: failing tests.** `stepsFor(['factory:hunt'])` has no questions/spec steps; `estimate` of a `factory:hunt` card skips `grilling` and `spec`; the consumption name; journey: a fixture issue labelled `factory:hunt` + `factory:building` shows a card titled « Chasse aux erreurs répétées » with that kind, in the building column, with no new button anywhere.
- [ ] **Step 2:** run them → FAIL. **Step 3:** implement (labels are string literals in the panel, no import from `scripts/`). **Step 4:** `npm test` and `npm run test:e2e` → PASS.
- [ ] **Step 5:** commit `feat: the board names the repeated-error hunt card (#708)`.

---

## Last check (after all tasks)

`npm run typecheck`, `lint`, `test`, `build`, `test:a11y`, `test:e2e`; `node scripts/sync.mjs` is **not** run by hand. PR summary « Essayé en vrai » : the relay tick cannot be played for real before merge — say so; after merge the factory's own board must show the card (≥ 50 deliveries, never hunted).
