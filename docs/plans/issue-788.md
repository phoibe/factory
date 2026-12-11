# Simplification 1/5 : l'agent et les modèles — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two request sizes, one short build route with a single final review, one lock as the only step guard, two model roles (« Réfléchir », « Exécuter »), two question modes (« Préciser », « Explorer »), and agent instructions under 1 000 lines.

**Architecture:** Code first (lock, relay, labels, models, panel), then the instructions that describe it. The lock (`agent/scripts/gate.mjs` + `problems()` of `journal-check.mjs`) becomes the only step guard; everything that existed only to back removed steps is deleted with its tests (upstream proof, fast lane, real-check, skills-fix, end note). `.factory/` is never edited: the bot commit `chore(factory): sync…` regenerates it after merge.

**Tech Stack:** Node 22 ESM, `node:test`, browser ES modules (panel), GitHub issue forms, Markdown instructions.

**Spec:** issue #788, « Spec (version 1) » (validated « go »). Copy kept at `/tmp/claude-0/-home-user-factory/6eeac300-5b9b-509c-ab25-d3371b75ea41/scratchpad/thread-788.txt`.

## Global Constraints

- Tests: `npm test` (whole suite) or `node --test test/<file>.test.mjs` (one file); never a bare `node --test`. `npm test -- x` does NOT filter (it appends to the glob).
- Tests of removed mechanisms are deleted with them, never skipped; every other test stays green.
- `agent/AGENT.md` + `agent/stages/*.md`: 2 428 lines today → **< 1 000** (`cat agent/AGENT.md agent/stages/*.md | wc -l`). Prose lines ≤ 160 characters (a line holding a `gh api …` command may be longer): the budget is met by cutting, not by un-wrapping.
- Keep the « ordres de bourse » / sensitive rules **verbatim** (scope check, security review, sensitive review rounds, « Portée non prouvée » flow); only their cross-references may change.
- Out of scope: automatic checks, production release, engine/runner, framing/foundation behaviour, size cap, list of installed skills, creating a changelog in projects without one.
- Size words: `small` → « petite demande », `large` → « grosse demande »; an old `medium` reads as `large` everywhere.
- Role ids `think` (« Réfléchir », default `fable`/`high`) and `execute` (« Exécuter », default `opus`/`medium`). Payload field: `models: { think: { model, effort }, execute: { model, effort } }`; no `economy` field any more.
- Explorer checkbox, as GitHub renders the form into the description: a line `- [x] Je veux explorer` (x or X) under `### Questions`.
- Round marker: every questions round, spec and project sheet the agent publishes ends (before the signature) with `<!-- factory-round -->`, replacing `<!-- factory-upstream … -->`. Readers accept both (projects not yet synced).
- No project name or link in any file of the factory (Pièges : nom de projet).
- Panel text: « vous », French; panel screens checked from 320 to 390 px.

## Review Focus

1. **A project not yet synced** gets the new payload (`models.think/execute`, no `economy`): its old AGENT.md falls back to its defaults table and keeps working; its old round comments end with `factory-upstream`, which `release.mjs` and `relay/state.mjs` must still accept (Task 1, test « an old round marker still hands the card back »).
2. **Old settings.json** with only `models.review` (plan left at default) must show `review`'s family under « Réfléchir »; one with `models.simple` only must show it under « Exécuter » (Task 2, `roleModel` tests).
3. **Old consumption records** (types `plan|code|review|audit|simple|pilot`, sizes `medium`, field `economy`) must land under « Réfléchir »/« Exécuter » and « Grosses » without being dropped (Task 2, `aggregate` tests).
4. **A project without CHANGELOG** (the factory itself) must never be refused for a missing changelog entry; a project with `docs/CHANGELOG.md` accepts `docs/changelog.d/<n>.md` (Task 1, `problems()` tests).
5. **A read-only org member** writing `<!-- factory-round -->` or `- [x] Je veux explorer` must count for nothing (Task 1 writers-markers test; Task 4 instruction: description trusted only through `thread.mjs`).

---

## Order

| Task | Marker | Depends on |
| --- | --- | --- |
| 1. Lock as the only guard; removed mechanisms out of the code | parallélisable | — |
| 2. Two model roles (catalog, relay payload, panel settings, consumption) | séquentielle (après la tâche 1) — shares `test/relay.test.mjs`, `agent/scripts/usage.mjs` consumers | 1 |
| 3. Board sizes, skipped-step alert out, « Je veux explorer » form installed by the sync | parallélisable | — |
| 4. Instructions rewrite: AGENT.md + build route stages | séquentielle (après les tâches 1 et 2) | 1, 2 |
| 5. Instructions: shorten the out-of-scope stages, fold `readme.md` into foundation, total < 1 000 | séquentielle (après la tâche 4) | 4 |

Line budget (target, guidance per file; the hard rule is the total):

| File | Today | Target | Task |
| --- | ---: | ---: | --- |
| AGENT.md | 387 | 150 | 4 |
| build.md | 236 | 45 | 4 |
| bugfix.md | 76 | 22 | 4 |
| grilling.md | 76 | 50 | 4 |
| spec.md | 75 | 25 | 4 |
| code-review.md | 119 | 28 | 4 |
| sensitive.md (new: verbatim bourse/sensitive rules) | 0 | 75 | 4 |
| design-pass.md | 150 | 55 | 4 |
| screenshots.md | 111 | 45 | 4 |
| docs.md | 97 | 30 | 4 |
| acceptance-fix.md | 43 | 16 | 4 |
| resume.md | 43 | 16 | 4 |
| fix-checks.md | 33 | 18 | 4 |
| visual-fix.md | 24 | 11 | 4 |
| update-branch.md | 15 | 9 | 4 |
| feedback.md | 9 | 6 | 4 |
| skills-fix.md | 32 | 0 (deleted) | 1 |
| readme.md | 75 | 0 (folded into foundation) | 5 |
| audit.md | 247 | 105 | 5 |
| hunt.md | 35 | 15 | 5 |
| framing.md | 192 | 80 | 5 |
| foundation.md | 122 | 62 | 5 |
| question.md | 70 | 36 | 5 |
| stack.md | 100 | 52 | 5 |
| ui-polish.md | 61 | 30 | 5 |
| **Total** | **2 428** | **981** | |

## « Pièges connus » touched (CLAUDE.md) — must stay green

| Rule (test) | Tasks |
| --- | --- |
| Panel after `await` (`panel-after-await`) | 2 (general settings, usage page) |
| Module memory reset in `onReset` (`panel-session`) | 2, 3 |
| `npm test`, `persist-credentials: false` (`workflow-test-scope`) | 3 (`sync.yml`) |
| Actions pinned on a 40-char sha (`workflow-pins`) | 3 (`sync.yml`, no new action) |
| Key jobs `runs-on` (`job-families`) | 3 (`sync.yml` unchanged `runs-on`) |
| Factory marker counts only from a trusted author, release.mjs included (`release`, `writers-markers`) | 1 (`factory-round`) |
| `writersOnly` before trust (`org-writers`, `writers`, `writers-markers`) | 1 |
| Thread lock matcher Bash/WebFetch/MCP (`thread-lock-tools`, `gate`) | 1 (gate edited, matcher untouched) |
| Relay survives a GitHub call failing once (`relay-chaos`) | 1 (relay `fabrication()` / checks path) |
| Agent levels (`agent-level`, `agent-levels-workflow`) | 1 (`skills-fix` out of `levelOf`), 4/5 (stage files ranked) |
| Trusted lists piped to `writers.mjs`, item fields via `--jq` only (`agent-trusted-lists`, `agent-item-fields`, `writers`) | 4, 5 (keep those command lines verbatim) |
| Outsider notes / thread reading rules (`outsider-notes`, `thread`, `lock-multi`) | 4 (AGENT.md compressed, rules kept) |
| Phone widths 320–390 (`phone-widths`, `e2e/phone-widths.e2e.mjs`) | 2, 3 |
| Panel-created issue strips `<!-- factory-` notes (`panel-chat`) | 3 (explore is a visible checkbox of the GitHub form, not a note; the panel chat path is untouched) |

---

### Task 1: Lock as the only guard; removed mechanisms out of the code

**Files:**
- Modify: `agent/scripts/gate.mjs`, `agent/scripts/journal-check.mjs`, `agent/scripts/fabrication.mjs`, `agent/scripts/journal.mjs`, `agent/scripts/alive.mjs`, `agent/scripts/release.mjs`, `agent/scripts/transcript.mjs`
- Delete: `agent/scripts/upstream.mjs`, `agent/stages/skills-fix.md`
- Modify: `scripts/relay/events.mjs` (`fabrication()` l.628-643, checks path l.765-790), `scripts/relay/shared.mjs` (`SKILLS_FIX_MARKER`, `STEP_NAMES`), `scripts/relay/state.mjs` (l.95-109), `scripts/lib/labels.mjs`, `scripts/labels-setup.mjs`, `scripts/stable.mjs` (l.69), `scripts/lib/agent-level.mjs`, `scripts/lib/run-title.mjs`
- Tests: `test/gate.test.mjs`, `test/journal-check.test.mjs`, `test/fabrication.test.mjs`, `test/journal.test.mjs`, `test/alive.test.mjs`, `test/release.test.mjs`, `test/writers-markers.test.mjs`, `test/relay.test.mjs` (skills-fix tests l.~600-700, 3713), `test/sim/world.mjs` (l.439, 533), `test/labels-setup.test.mjs`, `test/stable.test.mjs`, `test/agent-level.test.mjs`, `test/transcript.test.mjs`, `test/subagents.test.mjs` (code part only), `test/sync.test.mjs` l.72, `test/specs.test.mjs` l.225 (rename: « a hidden round marker is not kept in the saved spec »), `test/relay-watch.test.mjs` if its fixtures use the old marker.
- Delete tests: `test/upstream.test.mjs`, `test/fast-lane.test.mjs`; in `test/real-check.test.mjs` delete the gate tests (all but « the building stages ask… », « a fix that follows a recent delivery… », « after publishing… », which Task 4 handles).

**Interfaces:**
- Produces: `problems(files, readFile, stages, { stage, current, handing })` with `handing: 'pr' | 'checks' | null`; lines for: missing skills (plan, TDD, review, design pass), TDD proof, `entrée du journal des changements : …`, `captures : …`.
- Produces: `changelogExpected(readFile) → boolean` (`CHANGELOG.md` or `docs/CHANGELOG.md` readable) and `changelogDone(files) → boolean` (`CHANGELOG.md`, `docs/CHANGELOG.md`, `changelog.d/*.md` or `docs/changelog.d/*.md` in the branch files), exported from `fabrication.mjs`.
- Produces: journal entry `{ kind: 'shots', step: 'capture' | 'publish' }` for `node …/shots.mjs capture|publish`; `parseJournal` sets `run.shots` to the list of those entries.
- Produces: `summarize(runs, { stages, ui, small, changelog, captures })` — `changelog`/`captures`: `true` done, `false` missing (alert), `null` unknown (nothing said). Route line: « **Parcours** : grosse demande, avec un plan écrit » / « petite demande, sans plan » / « sans plan écrit ».
- Produces: `ROUND_MARKER = '<!-- factory-round -->'` in `release.mjs`; both readers accept `/<!-- factory-(round -->|upstream stage=)/`.
- Produces: `OBSOLETE_LABELS = ['factory:skills-alert']` in `scripts/lib/labels.mjs`.
- Produces: journal `ROLE_TAG` accepts `think|execute` and the old five ids, no `:amont`; the `run` entry no longer carries `models` nor `economy`; agent entries no longer carry `copy`.

- [ ] **Step 1: Write the failing tests**
  - `gate.test.mjs`: « a build in a project without CHANGELOG opens its PR without a changelog entry »; « a build in a project with docs/CHANGELOG.md is refused until docs/changelog.d/<n>.md exists » (refusal text matches `/journal des changements/`); « handing a PR with a changed screen to factory:checks is refused until shots.mjs publish ran » (refusal matches `/captures/`); « opening the PR does not ask for the captures »; « a PR body without « Essayé en vrai » is no longer refused ».
  - `fabrication.test.mjs`: « the route says grosse demande when a plan was written »; « summarize alerts a missing changelog entry and missing captures, and says nothing when unknown (null) »; « FAMILIES equals the display names of MODEL_FAMILIES » (moved from `upstream.test.mjs`).
  - `journal.test.mjs`: « shots publish is journaled with its step »; « [role:think] and [role:execute] are read »; « the run entry carries neither models nor economy ».
  - `alive.test.mjs`: « with no sub-agent, loading test-driven-development or systematic-debugging is the writing phase, writing-plans the plan phase ».
  - `release.test.mjs` / `writers-markers.test.mjs`: « a round ending with factory-round hands the card back »; « an old round marker still hands the card back »; « a read-only member's factory-round never ends the run ».
  - `labels-setup.test.mjs`: « an obsolete label (factory:skills-alert) is deleted, a 404 is ignored ».
  - `relay.test.mjs`: replace the skills-fix tests by « a PR whose journal lacks the review gets its Fabrication alert, no label and no catch-up run ».
- [ ] **Step 2: Run them, see them fail** — `node --test test/gate.test.mjs test/fabrication.test.mjs test/journal.test.mjs test/alive.test.mjs test/release.test.mjs test/writers-markers.test.mjs test/labels-setup.test.mjs test/relay.test.mjs`
- [ ] **Step 3: Implement**
  - `fabrication.mjs`: delete `parallelWaves`, `parallelLine`, `MAX_PARALLEL`, `LANE_EXITS`, `laneOf`, `laneLine`, `laneCheck`, `planned`, `PLAN_SKILLS`, `upstreamCheck`, `roleOf`, `bugMaker`, `UNPROVED_HOW`, `CATCH_UP`, the `'skills-fix'` stage name; add `changelogExpected`, `changelogDone`; `summarize` as above.
  - `journal-check.mjs`: `problems()` as above (changelog only for `build`/`bugfix`; captures only when `handing === 'checks'`, stage in `build|bugfix|audit|ui-polish`, `stages.screenshots !== false`, `uiChanged(files)` and no `shots` publish entry in any run). Delete `laneUpdate`, `upstreamUpdate`, `bugUpdate`, `upstreamSince`, `noteReminder`, `specReminder`, `trustedComments` and the transcript import; the CLI keeps only `report()` (no instruction calls it any more).
  - `gate.mjs`: delete `realCheckRefusal`, `REAL_CHECK`, `plain`, the « upstream » cause logic and its import; pass `handing: opensPr(...) ? 'pr' : 'checks'`. Do not touch `readsThread`, `THREAD_*`, the merge guard, `MAX_DENIALS`.
  - `journal.mjs`: as in Interfaces; delete `ROLE_DEFAULTS`/`roleModels`. `alive.mjs`: phases from skill entries as tested; drop lane and `task-review`/`short-check`.
  - `transcript.mjs`: delete `importTranscript` (only `upstream.mjs` and `journal-check.mjs` used it) and its tests.
  - Relay: `fabrication()` no longer adds/removes a label and returns `{ ui }`; the checks path drops `catchUp`/`skills-fix` firing; keep `showCaptures` and pass `captures` (from `postedCaptures`, after checks only) and `changelog` (`gh.getContent` of `CHANGELOG.md` / `docs/CHANGELOG.md` on the PR base, a failed read → `null`) to `summarize`. Remove `SKILLS_FIX_MARKER`, `STEP_NAMES` if unused.
  - `labels.mjs`: drop `skillsAlert` from `L` and `LABEL_DEFS`, add `OBSOLETE_LABELS`; `ensureLabels` sends `DELETE /repos/{repo}/labels/<name>` for each, ignoring 404. `stable.mjs`: only `factory:blocked` is a trouble. `agent-level.mjs`, `run-title.mjs`: drop `skills-fix`.
  - Delete `agent/scripts/upstream.mjs`, `agent/stages/skills-fix.md`.
- [ ] **Step 4: Run** `npm test` — expected: all green (instruction tests that read removed scripts are fixed here only where they import code; their text assertions are Task 4's).
- [ ] **Step 5: Commit** — `git add` the files by name, `git commit -m "refactor: the lock is the only step guard; upstream proof, fast lane, real check and skills catch-up removed (#788)"`

### Task 2: Two model roles

**Files:**
- Modify: `scripts/lib/models.mjs`, `scripts/lib/plan-limit-text.mjs`, `scripts/relay/launches.mjs` (l.49), `scripts/relay/pause.mjs` (only if `rolesUsing` signature changes), `agent/scripts/usage.mjs`, `panel/screen-general.mjs`, `panel/consumption.mjs`, `panel/screen-usage.mjs`, `panel/style.css` (l.845-854: `.mode-row`, `#without-fable`, `.economy-row`), `GLOSSARY.md`, `DESIGN.md` (« Réglages généraux » and « Consommation » layouts), `README.md` (mentions of modes / Revues allégées / five roles; also skills alert, end note, voie rapide, Essayé en vrai)
- Tests: `test/models.test.mjs`, `test/plan-limit-text.test.mjs`, `test/relay-models.test.mjs`, `test/relay-events.test.mjs` l.82, `test/relay.test.mjs` l.258/1609/2906, `test/usage.test.mjs`, `test/panel-consumption.test.mjs`, `test/panel-screens.test.mjs` / `test/panel-session.test.mjs` if they name the removed controls; e2e: update `e2e/general-settings.e2e.mjs`, `e2e/usage.e2e.mjs`, `e2e/phone-widths.e2e.mjs`; delete `e2e/mode-econome.e2e.mjs`, `e2e/modes.e2e.mjs`.

**Interfaces:**
- Produces: `MODEL_ROLES = [{ id: 'think', name: 'Réfléchir', help: 'Plan d’une grosse demande, relecture finale, revue de sécurité, relectures d’une review générale et de la chasse.', effort: 'high', default: 'fable' }, { id: 'execute', name: 'Exécuter', help: 'Code et petites tâches : aides au code, captures, recherches, corrections du design.', effort: 'medium', default: 'opus' }]`.
- Produces: `LEGACY_ROLES = { think: ['plan', 'review'], execute: ['code', 'simple'] }`; `roleModel(raw, id)` / `roleEffort(raw, id)` take the saved value of `id`, else of the first legacy id that holds a valid value, else the default.
- Produces: `resolveModels(raw) → { think: { model, effort }, execute: { model, effort } }` (the payload `models`). Deleted: `economyOn`, `MODES`, `modeOf`, `hasFable`, `withoutFable`.
- Produces (`panel/consumption.mjs`): `TASK_TYPES` = `think` (« Réfléchir »: `plan`, `final-review`, `review-round`, `scope-check`, `security`, `audit`, `questions` « questions et fiche (avant ce changement) », `other`) and `execute` (« Exécuter »: `questions` « questions et spec », `build`, `fixes`, `design-critique`, `audit` « review générale, amélioration UI et chasse », `research`, `screenshots`, `other`); `taskType({ type, kind }) → { type, kind }` maps old records: `plan|review|audit → think`, `code|simple|pilot → execute`; kinds `short-check → review-round`, `parts|history → audit`, `bug|framing → questions`, `task-review → build`, `review-fix|owner-fix|checks-fix → fixes`, unknown → `other`. Size of a record: `medium` counts as `large`. `aggregate(runs, { from, to, size, cost })` (no `economy`).
- Produces (`usage.mjs`): role tags `think|execute` (old ids accepted and kept as written), record without `economy`, `pilotKind` without `skills-fix`; the main session stays `type: 'pilot'` in the raw record (mapped to « Exécuter » by the panel).

- [ ] **Step 1: Failing tests** — `models.test.mjs`: « two roles, Réfléchir then Exécuter, with their defaults »; « Réfléchir takes the saved plan, else review; Exécuter the saved code, else simple » (e.g. `{ models: { review: 'opus' } }` → think `opus`; `{ efforts: { simple: 'high' } }` → execute effort `high`); « a new key wins over the legacy ones »; « resolveModels has exactly think and execute ». `relay-models.test.mjs`: « the payload carries models.think and models.execute and no economy ». `panel-consumption.test.mjs`: « old records land under Réfléchir and Exécuter » (one record per old type); « the size filter: Petites, Grosses; a medium record counts as Grosses »; « no economy filter ». `usage.test.mjs`: « [role:think] [kind:final-review] is recorded as think/final-review »; « the record has no economy field ». `plan-limit-text.test.mjs`: phrases for the two roles.
- [ ] **Step 2: Run** `node --test test/models.test.mjs test/relay-models.test.mjs test/panel-consumption.test.mjs test/usage.test.mjs test/plan-limit-text.test.mjs` — FAIL.
- [ ] **Step 3: Implement** the interfaces. Panel « Modèles » fieldset: the two role rows only (no « Mode » list, no « Se passer de Fable », no « Revues allégées »), note: « L’agent principal de chaque lancement garde le modèle de la routine du projet sur claude.ai : la factory ne peut pas encore le changer. « Exécuter » sert à ses aides en attendant. ». `writeGeneral` writes `machine, models, efforts, night` and drops any `economy` key from the file; the saved `models`/`efforts` hold only non-default `think`/`execute` (old keys disappear on save). Focus fallback after re-render: `model-think`. `screen-usage.mjs`: `SIZES = [['all', 'Toutes les demandes'], ['small', 'Petites'], ['large', 'Grosses']]`, no economy select nor state. `plan-limit-text.mjs`: `ROLE_PHRASES = { think: 'Réfléchir', execute: 'Exécuter' }` worded to read after « pour ». Update GLOSSARY (« Rôle de modèle » = two roles; delete « Mode », « Se passer de Fable », « Revues allégées », « Voie rapide », « Contrôle court », « Note de fin de demande » entries or mark them retired), DESIGN.md layouts, README.
- [ ] **Step 4: Run** `npm test`, then `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:e2e` (general settings, usage, phone widths 320/360/375/390: no side scroll). Expected: green.
- [ ] **Step 5: Commit** — `feat: two model roles, Réfléchir and Exécuter, settings carried over (#788)`

### Task 3: Board, explore checkbox, form installed by the sync

**Files:**
- Modify: `panel/screen-board.mjs` (l.615-616 alert, l.945 signature), `panel/eta.mjs` (`BUILD_DEFAULTS`, `SIZE_WORDS`, estimate parsing l.139-150), `.github/ISSUE_TEMPLATE/feature.yml`, `scripts/sync.mjs`, `.github/workflows/sync.yml` (`git add -f` line)
- Tests: `test/panel-eta.test.mjs`; Create `test/feature-template.test.mjs`; `test/sync-workflow.test.mjs` if it pins the `git add` line.

**Interfaces:**
- Produces: `BUILD_DEFAULTS = { small: 20, large: 45 }`; an estimate `size=medium` is read as `large`; `SIZE_WORDS = { small: 'petite demande', large: 'grosse demande' }`.
- Produces: `feature.yml` gains, after `why`, a `checkboxes` field `id: explore`, `label: Questions`, one option `Je veux explorer` (unchecked by default, not required). GitHub renders it as `### Questions` then `- [x] Je veux explorer` / `- [ ] Je veux explorer`.
- Produces: `sync()` copies `<factory>/.github/ISSUE_TEMPLATE/feature.yml` to `<project>/.github/ISSUE_TEMPLATE/feature.yml` (creating the folder), and `sync.yml` adds it with `git add -f .github/ISSUE_TEMPLATE/feature.yml`.
- Why a visible checkbox and not a hidden marker: the form is filled by the owner on GitHub, so the line is part of a description the agent already trusts only when `thread.mjs` shows it as trusted; a visible line survives every strip of `<!-- factory-… -->` notes, needs no new label, and an outsider's copy of it is ignored like any outsider text.

- [ ] **Step 1: Failing tests** — `panel-eta.test.mjs`: « kindText says grosse demande for large and for an old medium »; « no history: a large build announces about 45 min, a small one about 20 » (replaces « a medium build announces about 25 min »; adjust l.232 « medium » case to large). `feature-template.test.mjs`: « the feature form offers « Je veux explorer », unchecked and optional »; « the sync installs the factory's feature form in the project » (temp project dir, compare bytes); « the sync workflow commits the form ».
- [ ] **Step 2: Run** `node --test test/panel-eta.test.mjs test/feature-template.test.mjs` — FAIL.
- [ ] **Step 3: Implement.** Board: delete the `factory:skills-alert` paragraph and its entry in `yoursSig`. Keep `sync.yml` pins, `runs-on`, permissions unchanged.
- [ ] **Step 4: Run** `npm test`; `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:e2e` (board size tag at 320–390 px).
- [ ] **Step 5: Commit** — `feat: two sizes on the board, « Je veux explorer » in the feature form (#788)`

### Task 4: Instructions rewrite — AGENT.md and the build route

**Files:**
- Modify: `agent/AGENT.md`, `agent/stages/{build,bugfix,grilling,spec,code-review,design-pass,screenshots,docs,acceptance-fix,resume,fix-checks,visual-fix,update-branch,feedback}.md`
- Create: `agent/stages/sensitive.md` (verbatim: build 4 ter « Vérification de portée », 5 bis « Revue de sécurité », the « Changement sensible ou ordres de bourse » rounds of code-review.md, bugfix 2 bis, acceptance-fix 2 bis, resume « Portée non prouvée »; only « étape 4 ter de `build.md` »-style references rewritten to `sensitive.md`)
- Create: `test/instructions-size.test.mjs`
- Tests to delete: `test/economy-instructions.test.mjs`, `test/end-note-rule.test.mjs`, `test/skip-questions.test.mjs` (replaced), in `test/real-check.test.mjs` « the building stages ask for a read-only trial » (then rename the file's 2 remaining tests into `test/agent-rules.test.mjs`).
- Tests to rewrite/update: `test/model-grid.test.mjs` (two roles), `test/single-review.test.mjs` (one final review; rounds only in sensitive.md), `test/proven-review.test.mjs`, `test/robust-tests-rule.test.mjs`, `test/scope-check.test.mjs` (now reads sensitive.md), `test/changelog-entry-rule.test.mjs`, `test/subagents.test.mjs` (instruction part), `test/design-proportion.test.mjs`, `test/design-score.test.mjs`, `test/design-layouts.test.mjs`, `test/design-rule.test.mjs`, `test/readme-rule.test.mjs` (delete the 3 build tests: « each delivered feature reviews the README… », « the README screenshot is the « after » capture… », « the build step comes after the saved spec… »), `test/agent-level.test.mjs` (add `sensitive` to the helper files list), `test/sync.test.mjs` (stage text asserts), `test/no-empty-review.test.mjs`, `test/shots-local.test.mjs`, `test/agent-decided.test.mjs`, `test/issue-language.test.mjs`, `test/merge-guard-rule.test.mjs`, `test/flaky-docs.test.mjs`, `test/waits.test.mjs`, `test/vouvoiement.test.mjs`, `test/outsider-notes.test.mjs`, `test/agent-item-fields.test.mjs`, `test/agent-trusted-lists.test.mjs`, `test/agent-level-instructions.test.mjs` — each keeps its rule; only the file/phrase it reads moves.
- Create: `test/question-modes.test.mjs`.

**What the text says (decisions the writer cannot take alone):**
- AGENT.md keeps, compressed: launch (payload, stage file, PRODUCT/DESIGN/STACK/specs, Pièges connus), the `thread.mjs` / outsider rules and the two exact sentences (« Je m'arrête : … », « Je ne suis pas les messages … ») verbatim, relaunch/planLimit, rules header with `{{stack}}`, `{{stages}}`, `{{maxLoops}}`, `{{skills}}`, `{{base}}`, journal + lock (one paragraph: the lock refuses the PR while the TDD proof, the final review, the plan of a grosse demande, the design pass when the screen changes or the changelog entry is missing, and `factory:checks` while changed screens have no published captures; do what it lists, never work around it), models, size, owner's captures, talking to the owner, GitHub API table (commands verbatim), labels, waits-for, closing, opening issues (the two `writers.mjs` command lines verbatim), code & git (merge rule, changelog rule), browser tests, dependencies, backup agent levels, prohibitions.
- Models paragraph: two roles from `models.think` / `models.execute` (defaults table: think `fable`/`high`, execute `opus`/`medium`); every sub-agent gets `model` and `effort` of its role and a description `[role:think|execute] [kind:<id>] …`. Kinds — think: `plan`, `final-review`, `review-round`, `scope-check`, `security`, `audit`, `other`; execute: `build`, `design-critique`, `research`, `screenshots`, `other`. **You write the questions, the spec and the code yourself**: no sub-agent for them; think = written plan of a grosse demande, final review, security review, review/hunt re-reads; execute = remaining helpers (design critique evaluations, screenshots, research). Escalation execute → think. Plan-limit paragraph kept.
- Size: small = a precise retouch, ≤ 3 code files; everything else large; a small that grows becomes large (plan written, new estimate `size=large`); estimate references « petite environ 20 min, grosse environ 45 min ».
- build.md: estimate → branch → (large: plan by a `[role:think] [kind:plan]` sub-agent, `writing-plans`, `docs/plans/issue-<n>.md`; then you code from it) → TDD (skill `test-driven-development`, Tests robustes rule kept short) → sensitive? `sensitive.md` → **one final review** by a fresh `[role:think] [kind:final-review]` sub-agent following code-review.md → you fix what it confirmed, **no new review** (sensitive/bourse: rounds of `sensitive.md`) → design pass if the screen changes and not a retouch → STACK.md if a library changes → saved spec (`specs.mjs save`) → changelog entry → local checks → PR → screenshots → closing message. Gone: fast lane, `journal-check.mjs` calls, e2e journey per criterion (step 4 bis), real-conditions trial (7 bis), README (6 quater), end note, task review, parallel worktrees.
- bugfix.md: never asks a question (you fix the most likely reading and say in the PR what you understood; you write to the owner only when truly blocked: a missing access or key); `systematic-debugging` yourself; same single final review; « Pourquoi ça n'avait pas été vu » kept.
- grilling.md + spec.md: mode **Préciser** (default): one round of at most 3 questions with recommendations, only if the request is ambiguous; then a short spec, posted with `factory:spec-review` + `factory:auto-go` (build starts alone) unless the « validation de chaque spec » stage is on; a sensitive request also starts without validation, its questions bear on what makes it sensitive and the spec proposes exploring in one line. Mode **Explorer**: when the trusted description has `- [x] Je veux explorer` or the owner wrote « explorons » before the build started; numbered rounds (≤ 8 questions each, recommendation ➡️), as many as needed, then a summary spec that waits for « go ». The agent may suggest exploring in one line, never switches by itself. « explorons » after the build started: answer that the build is under way and propose to abandon and recreate the request with the box checked (in feedback.md). Every round and spec ends with `<!-- factory-round -->`. The hidden `factory-build-note` is removed (only the fast lane read it); `factory-split`, `factory-decided` and the grill-with-docs documents keep their behaviour, one or two lines each.
- code-review.md: the reviewer's two lists and the proof rule kept; « Avant de corriger » kept; the PR `Code review` section kept; rounds text only « sensitive / bourse: see sensitive.md ».
- design-pass.md, screenshots.md, docs.md: same behaviour, repetition removed; screenshots 3 bis (README capture) removed.

- [ ] **Step 1: Failing tests** — `instructions-size.test.mjs`: « Task 4 files fit their budget » (table above, ±10 %), « skills-fix.md no longer exists », « no prose line over 160 characters ». `question-modes.test.mjs`: « Préciser is the default: at most 3 questions, only when ambiguous, then the build starts alone (auto-go) »; « the « valider chaque spec » setting makes the short spec wait for go »; « Explorer: checkbox or « explorons », numbered rounds of 8 at most, a summary that waits for go »; « the agent never switches to Explorer by itself »; « a bug never asks a question »; « every round ends with factory-round ». `model-grid.test.mjs`: « AGENT.md holds the two-role table with its defaults »; « no stage names role plan, code, review, audit or simple, nor [role:plan:amont], nor economy ». `single-review.test.mjs`: « one final review, fixes without a new review, rounds only in sensitive.md ». Grep guards (in `instructions-size.test.mjs`): none of `journal-check.mjs`, `upstream.mjs`, `docs/notes/`, `Essayé en vrai`, `voie rapide`, `lane fast`, `task-review`, `isolation: "worktree"`, `Revues allégées`, `readme.md` (except foundation, Task 5) appears in Task 4 files.
- [ ] **Step 2: Run** `node --test test/instructions-size.test.mjs test/question-modes.test.mjs test/model-grid.test.mjs test/single-review.test.mjs` — FAIL.
- [ ] **Step 3: Rewrite** the files to the budget. Diff the bourse/sensitive paragraphs against `git show origin/main:agent/stages/build.md` to prove they are verbatim.
- [ ] **Step 4: Run** `npm test` — green; `cat agent/AGENT.md agent/stages/*.md | wc -l` noted for the PR.
- [ ] **Step 5: Commit** — `docs(agent): short build route, one final review, two question modes (#788)`

### Task 5: Out-of-scope stages shortened, total under 1 000

**Files:**
- Modify: `agent/stages/{audit,hunt,framing,foundation,question,stack,ui-polish}.md`
- Delete: `agent/stages/readme.md` (its rules and model move into `foundation.md`, ~12 lines)
- Tests: `test/instructions-size.test.mjs` (extend: every file's budget, **total < 1 000**), `test/security-pass.test.mjs`, `test/error-hunt.test.mjs` (the hunt reads existing notes, otherwise the history — keep; « reads the end notes first » becomes « reads the notes already written, else the history »), `test/stack-neutral.test.mjs`, `test/question-stage.test.mjs`, `test/readme-rule.test.mjs` (now reads foundation.md), `test/design-*.test.mjs`, `test/agent-level.test.mjs` (drop `readme`), `test/sync.test.mjs` l.317, `test/relay-hunt.test.mjs`, `test/panel-stack.test.mjs`, `test/agent-level-instructions.test.mjs`.

- [ ] **Step 1: Failing test** — extend `instructions-size.test.mjs`: « the agent instructions are under 1 000 lines » (`AGENT.md` + `stages/*.md`), « readme.md no longer exists », per-file budgets of Task 5.
- [ ] **Step 2: Run** `node --test test/instructions-size.test.mjs` — FAIL.
- [ ] **Step 3: Shorten** without changing behaviour: remove repetitions and everything about removed mechanisms (`[role:plan:amont]`/upstream line in framing → you write the sheet yourself and end it with `<!-- factory-round -->`; `models.audit`/`[role:audit]` → `models.think`/`[role:think] [kind:audit]`; `journal-check.mjs` calls; « Essayé en vrai » lines in audit, ui-polish, foundation; new end notes). Keep the security pass and hunt rules, the trusted `writers.mjs` command lines and the `STACK.md` template verbatim.
- [ ] **Step 4: Run** `npm test`; `cat agent/AGENT.md agent/stages/*.md | wc -l` < 1 000.
- [ ] **Step 5: Commit** — `docs(agent): instructions under 1 000 lines (#788)`

## PR notes (for the final summary)

Lines added/removed (`git diff --shortstat origin/main...HEAD`), labels removed (`factory:skills-alert`), settings removed (« Mode » Économe/Compromis/Poussé, « Se passer de Fable », « Revues allégées », the five roles), stage removed (`skills-fix`, « Rattrapage des étapes »), instruction lines 2 428 → n. The factory-template repository (outside this repo) still has the old `feature.yml`: new projects get the new form at their first sync.
