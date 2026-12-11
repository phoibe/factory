# Simplification 2/5 : les contrôles et la mise en production — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three project commands (quick checks, full suite, deploy), lighter default checks, one checks pass per PR and code version, a « Suite complète » button, two release modes on a single branch (no preprod, no « Externe »), and a « Projet sensible » switch that replaces every « ordres de bourse » rule.

**Architecture:** Config first (`config-core.mjs`, schema, defaults, `checks.mjs`), then the relay (delete the re-run on a moved base, add the full suite, rewrite the release on `main` + tag + `production` branch, retire preprod once), then the panel, then the agent instructions. Deleting wins over adapting: the mix re-run (#706/#779), `noEffectPaths`/`checksReadDocs`, preprod sync and « Externe » go with their tests. `.factory/` is never edited.

**Tech Stack:** Node 22 ESM, `node:test`, GitHub Actions (`relay.yml` reusable workflow), browser ES modules (panel).

**Spec:** issue #790 « Simplification 2/5 : les contrôles et la mise en production » (items 1–6). Out of scope: wake-ups, watchdog, machine queue and its schedules (`machine-suites`, `machine-turn.mjs`: untouched, preprod mentions there stay), runners, project-specific code cleanup, size cap.

## Global Constraints

- Tests: `npm test`, or `node --test test/<file>.test.mjs`; never a bare `node --test`. Tests of removed mechanisms are deleted with them.
- Config keys (exact): `commands: { quick?, full?, deploy? }` (strings, 1–500 chars, no line break, same rule as `extraChecks[].command`); `sensitive: boolean` (default false); `production: 'auto' | 'approval'`; new checks ids `claudeMd` (on), `preview` (off), `liveCheck` (off).
- Default checks: `typecheck, lint, test, build, audit, claudeMd` **on**; `a11y, e2e, preview, liveCheck` **off**; a new extra check starts **off**. A key a project's `factory.config.json` already holds keeps its value (`boolMap` already does that — no migration writes).
- Release signal kept for project deploy scripts until step 4: the release issue labelled `factory:production`, closed by the relay after the tag `vX.Y.Z` exists.
- Every new workflow action pinned on a 40-char sha with `# vN`; code jobs `runs-on` only `vars.FACTORY_RUNS_ON`, key jobs only `vars.FACTORY_RUNS_ON_KEYS`; code jobs `contents: read`, `persist-credentials: false`, no secret.
- Relay writes after a merge/tag go through `inPlace`; a step that fails before its first write is replayed (`retriedLater`).
- No project name or link in any factory file; text the relay writes on a card never copies project-controlled text raw (a project command is never quoted in a card).
- Panel: async actions keep `const project = app.current` before the first `await` and recheck after; module memory cleared in `onReset`; « vous », French; header checked 320–390 px.

## Review Focus

1. **Main moved during the release's full suite** — the release must not tag an untested commit: it re-runs the suite on the new head (Task 4 test « main moved while the suite ran: the suite runs again, nothing is tagged »).
2. **A project still on preprod with open PRs based on it** — after the one-time merge, those PRs are retargeted to `main` before the branch is deleted, and a GitHub failure at any point is finished by the next tick (Task 4 chaos passage).
3. **Old configs**: `production: 'external'`, a stack sheet « Manuelle », `noEffectPaths`, `checksReadDocs` — read without warning loop; « Externe » shows as « Sur mon accord » (Task 1 `config.test.mjs`).
4. **A red full suite twice** — only one open « Réparer la suite complète » card, and only a trusted card counts as that card (Task 3 test).
5. **Sensitive project switched on while « Automatique » was saved** — effective mode is « Sur mon accord » everywhere (relay merge, panel button, sync render) (Task 1 + Task 5 tests).

---

## Order

| Task | Depends on |
| --- | --- |
| 1. Config contract, defaults, `checks.mjs` commands and CLAUDE.md check | — |
| 2. One checks pass per PR and code version | 1 |
| 3. Full suite (relay jobs, state, urgent card, panel button) | 1 |
| 4. Release on main: two modes, tag, `production` branch, deploy command, preprod retired | 1, 3 |
| 5. Sensitive project: switch in the panel, payload, instructions without « bourse » | 1, 4 |
| 6. Docs and PR notes | all |

### Task 1: Config contract, defaults and checks

**Files:** `scripts/lib/config-core.mjs`, `schema/factory.config.schema.json`, `defaults/factory.config.json`, `scripts/checks.mjs`, `panel/screen-rules.mjs` (checks fieldset, commands, production radios), `scripts/sync.mjs` (`{{base}}` var removed, `{{production}}` added). Tests: `test/config.test.mjs`, `test/checks.test.mjs`, `test/project-checks.test.mjs`, `test/sync.test.mjs`, `e2e/extra-checks.e2e.mjs`, new `e2e/project-commands.e2e.mjs`.

**Interfaces (produces):**
- `PRODUCTION_MODES = ['auto', 'approval']`; `effectiveProduction(config, delivery)`: `config.sensitive === true` → `'approval'`; `'external'` (saved) or sheet « Manuelle » → `'approval'`; else saved value, else `'auto'`. Delete `PREPROD_BRANCH`, `workBranch`, `noEffect*`, `parseNoEffectPaths`, `wholeProjectLine`, `noEffectPath`, `noEffectHint`, `noEffectProblem`, `noEffectSettings`.
- `parseCommands(input, warnings) → { quick?, full?, deploy? }`; `resolveConfig` sets `config.commands` only when one is set, `config.sensitive = input.sensitive === true`; `noEffectPaths`/`checksReadDocs` are ignored silently (no warning).
- `checks.mjs`: `CHECKS` gains `{ id: 'claudeMd', label: 'CLAUDE.md (300 lignes au plus)' }` computed in process: `claudeMdResult(dir) → { status: 'pass'|'fail', note }` (absent file → pass; > 300 lines → fail, note gives the count). `planChecks(enabled, pkg, { commands, full })`: with `commands.quick`, one check `{ id: 'quick', label: 'Contrôles rapides', run: ['bash','-c',quick] }` replaces typecheck/lint/test/build; `--full` with `commands.full` runs `{ id: 'full', label: 'Suite complète', run: ['bash','-c',full] }` plus audit and claudeMd; `--full` without it runs the PR plan with `a11y` and `e2e` forced on. The factory repo keeps `node --test test/*.test.mjs` in both modes.
- Sync: `vars.production = effectiveProduction(config, null) === 'approval' ? 'sur mon accord' : 'automatique'`; `base` removed (AGENT.md says `main`).

- [ ] **Step 1: Failing tests** — `config.test.mjs`: « defaults: a11y, e2e, preview, liveCheck off; claudeMd on »; « a saved a11y: true stays on »; « external and a Manuelle sheet read as approval »; « sensitive forces approval »; « commands keep one-line strings ≤ 500, a bad one is warned and dropped »; « noEffectPaths and checksReadDocs are ignored without warning ». `checks.test.mjs`: « quick replaces typecheck, lint, test and build »; « --full runs the full command, audit and claudeMd »; « --full without a full command forces a11y and e2e »; « CLAUDE.md of 301 lines is red, 300 green, absent green ». `sync.test.mjs`: AGENT.md rendered with `{{production}}`, no `{{base}}` left.
- [ ] **Step 2: Run** `node --test test/config.test.mjs test/checks.test.mjs test/sync.test.mjs` — FAIL.
- [ ] **Step 3: Implement.** Schema: `production` enum `["auto","approval"]` (keep `"external"` accepted, described « lu comme approval »), add `commands`, `sensitive`, the three check ids; remove `noEffectPaths`, `checksReadDocs`. Panel « Contrôles automatiques »: labels `claudeMd` « CLAUDE.md de 300 lignes au plus », `preview` « Vérification de la preview », `liveCheck` « Vérification du site après la mise en production (retour arrière automatique) »; a « Commandes du projet » fieldset with three inputs `cmd-quick` « Contrôles rapides (à chaque modification) », `cmd-full` « Suite complète », `cmd-deploy` « Mise en production d'une version (facultatif, reçoit le numéro) », placeholder « Scripts npm habituels » for the first two; empty input deletes the key. Production radios: two only. Delete `noEffectFieldset` and its save check. A new extra check row starts `enabled: false`.
- [ ] **Step 4: Run** `npm test`; e2e `extra-checks`, new `project-commands` (fill three commands, save, file holds `commands`), `phone-widths` on « Paramètres ». Delete `e2e/no-effect-files.e2e.mjs`.
- [ ] **Step 5: Commit** — `feat: project commands, lighter default checks, CLAUDE.md check (#790)`

### Task 2: One checks pass per PR and code version

**Files:** `scripts/relay/delivery.mjs` (`mergePr` l.87-126: block deleted), `scripts/lib/mix.mjs` (keep `FACTORY_FILES`, `CONFIG_FILE`, `isDocFile`, `COMPARE_MAX_FILES`; delete the rest), `panel/checked.mjs` + `scripts/lib/checked.mjs` (note = `{ sha }`; delete `merging`, `why`, `rerunText`, `rerunCardText`), `panel/live.mjs` (rerun line), `scripts/relay/events.mjs` (report l.748-756, 770-774, 800-801; synchronize guard; preview gate l.813), `.github/workflows/test.yml` (drop `push: main`), `scripts/stable.mjs` (`ready`: drop `mainGreen`, the promote job already runs the tests). Tests: delete `test/relay-mix.test.mjs`, `test/panel-rerun-card.test.mjs`; trim `test/mix.test.mjs`; `test/relay-chaos.test.mjs` (passages l.56 and l.64), `test/relay.test.mjs`, `test/stable.test.mjs`, `test/panel-checked*` if any.

**Interfaces (produces):** `stillGreen(pr) → Promise<boolean>` in `events.mjs`: `readChecked(pr.body)?.sha === pr.head.sha`, or `gh.compareAll(note.sha, pr.head.sha)` is `ahead`, read in full (`commits.length === total_commits`, files < `COMPARE_MAX_FILES`) and every file is under `FACTORY_FILES`. On a `synchronize` of a PR at `factory:acceptance` (or `factory:visual-review`) where `stillGreen` is true: write the note `{ sha: head }`, decision `ignore` « mise à jour des fichiers de la factory : contrôles déjà verts ». A read failure counts as not green (checks run).

- [ ] **Step 1: Failing tests** — `relay.test.mjs`: « a green PR whose base moved is merged without new checks »; « a push that only brings .factory/ files to a green PR keeps it green, no checks job »; « a push with one project file re-runs the checks »; « a red/unreadable compare re-runs the checks »; « with checks.preview off, a green PR goes to the recette without preview-check dispatch ». `relay-chaos.test.mjs`: passage l.56 becomes « two features built together: each merged on its own green checks » (one checks run per PR). `stable.test.mjs`: `readyToPromote` without `mainGreen`.
- [ ] **Step 2: Run** `node --test test/relay.test.mjs test/relay-chaos.test.mjs test/stable.test.mjs` — FAIL.
- [ ] **Step 3: Implement.** Preview gate: `previews = next === 'acceptance' && config.checks.preview === true && (preview ? true : await hasPreviews(prNumber))`. Chaos `base` config sets `checks.preview: true` where its passage expects a preview.
- [ ] **Step 4: Run** `npm test` — green.
- [ ] **Step 5: Commit** — `refactor: one checks pass per PR and code version (#790)`

### Task 3: Full suite

**Files:** create `scripts/relay/suite.mjs` (part `suitePart(ctx)`), `panel/suite.mjs` (pure text), modify `scripts/relay.mjs` (compose part, command `suite-report`), `scripts/relay/events.mjs` (`eventFromPayload`: `suite`), `scripts/lib/labels.mjs` (`SUITE_RED_MARKER = '<!-- factory-suite-red -->'`, `SUITE_PAYLOAD = '{"suite":true}'`), `.github/workflows/relay.yml` (decide output `suite`, jobs `suite` and `suite-report`), `panel/index.html`, `panel/screen-header.mjs`, `panel/style.css`. Tests: create `test/relay-suite.test.mjs`, `test/panel-suite.test.mjs`, `e2e/full-suite.e2e.mjs`; keep green `test/job-families.test.mjs`, `test/workflow-pins.test.mjs`, `test/workflow-test-scope.test.mjs`, `test/phone-widths.test.mjs`.

**Interfaces (produces):**
- State `gh.getState('suite')` / `setState('suite', v)`, `v = { sha, state: 'running'|'pass'|'fail', at, runId?, release? }`.
- `startSuite({ release = null }) → { sha } | null`: reads the default branch head; same sha already `running` for less than `checksJobMinutes` → null; else writes `running` then sets `outputs.suite = sha`.
- `suiteReport({ sha, result, transient, runId })` (under the queue lock): transient/cancelled → state removed, nothing else; `pass`/`fail` written; `fail` → one open card (labels `factory:bug`, `factory:urgent`; body `AGENT_MARKER`, `SUITE_RED_MARKER`, link to the run, no command text) titled **« Réparer la suite complète »**, unless an open `trustedCard` with the marker exists; `pass` with `release` → `releaseToProduction(release)` (Task 4).
- Events: `{"suite":true}` (panel) and `{"suite":{"release":n}}` (relay) → `{ kind: 'suite', release }`.
- Workflow: job `suite` (code job: `needs: decide`, `if: needs.decide.outputs.suite != ''`, checkout `ref: ${{ needs.decide.outputs.suite }}`, `persist-credentials: false`, rules from the default branch as in `checks`, machine turn `--kind deploy --label "suite complète"`, `checks.mjs . --full --config …`, timeout `checksMinutes`); job `suite-report` (key job, `relay.mjs suite-report --sha --result --transient`).
- Panel: `suiteLine(state, now) → { tone: 'ok'|'bad'|'busy'|'none', text }` e.g. « Suite complète : verte · abc1234 · il y a 2 h », « rouge », « en cours… », « jamais lancée ». Button `#suite-run` « Lancer la suite complète » in the project header; it dispatches `factory.yml` with `SUITE_PAYLOAD` on `repo.default_branch`, then reads the state ref (`/git/ref/factory/state-suite` → `/git/commits/<sha>` message JSON) every minute while `running`. Memory `suite = { repo, state }` cleared in `onReset`.

- [ ] **Step 1: Failing tests** — `relay-suite.test.mjs`: « the panel's dispatch starts the suite on main's head »; « a second ask on the same head while running starts nothing »; « red opens one urgent bug card; red again does not open a second »; « an outsider's issue with the marker is not that card »; « green with a release goes on with the release »; « an outage leaves no verdict and no card »; chaos-style « a GitHub call failing once in suiteReport is finished by the replay ». `panel-suite.test.mjs`: the four `suiteLine` texts. `e2e/full-suite.e2e.mjs`: click, dispatch sent with `{"suite":true}`, line shows « en cours… », then « verte »; at 320 and 390 px no side scroll.
- [ ] **Step 2: Run** `node --test test/relay-suite.test.mjs test/panel-suite.test.mjs` — FAIL.
- [ ] **Step 3: Implement** as above; pin no new action (reuse the shas already in `relay.yml`).
- [ ] **Step 4: Run** `npm test`; `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:e2e`.
- [ ] **Step 5: Commit** — `feat: « Suite complète » per project, red opens an urgent fix (#790)`

### Task 4: Release on main — two modes, preprod retired

**Files:** `scripts/relay/delivery.mjs` (`mergePr`, `afterMerge`, `releaseToProduction`, `cutChangelog`, `rollbackRelease`, `checkLive`, `syncVersionTag`; delete `ensurePreprod`, `syncPreprod`), `scripts/relay/watch.mjs` (l.199 → `retirePreprod`), `scripts/relay/shared.mjs`, `scripts/relay.mjs` (command `deploy-report`), `scripts/lib/github.mjs` (`deleteBranch`), `.github/workflows/relay.yml` (decide output `deploy`, jobs `deploy`, `deploy-report`; comments on preprod), `agent/scripts/journal-check.mjs` (`closestBase` without `origin/preprod`, message without « branche de départ preprod »), `agent/AGENT.md` l.129-137, `panel/screen-header.mjs` (release dialog, `productionModeChanged`, gap on main, `drawSub`), `panel/production.mjs` (`external` gone), `panel/screen-rules.mjs` (`updateTrigger` without preprod). Tests: `test/relay.test.mjs`, `test/relay-delivery.test.mjs`, `test/relay-release-events.test.mjs`, `test/changelog.test.mjs`, `test/version-tag.test.mjs`, `test/panel-production.test.mjs`, `test/journal-check.test.mjs`, `test/relay-chaos.test.mjs` (two new passages); e2e `release*.e2e.mjs`, `phone-release`, `production-gap`, `project-trigger`, `version-tag`, `done-cards`, `errors`, `project-switch`.

**Interfaces (produces):**
- `mergePr`: always into the default branch. `auto`: `followMain` + `checkLive` only if `config.checks.liveCheck === true`. `approval`: label `factory:awaiting-production` + the existing « C'est fusionné ✅ … « Mise en production » » message.
- `releaseToProduction(issue)`: version from the issue (always required; `/^\d+\.\d+\.\d+$/`, tag absent) → `suite` state `pass` on the default branch head? else `startSuite({ release: issue })`, comment « Je lance la suite complète sur cette version avant la mise en production. » and return → cut the changelog on the default branch (only if a `Non publié` section exists; the cut commit only touches the changelog files, so the suite verdict of its parent stands) → tag `vX.Y.Z` + release notes (`tagRelease`) → if `config.commands.deploy`: `outputs.deploy = JSON { version, sha }`; else fast-forward (create if absent) branch `production` to the tag, and the first time say « Réglez votre hébergeur pour publier la branche « production ». » → `factory:awaiting-production` off → `liveCheck` on: `checkLive`; off: `endRelease(… state 'live', unchecked)`, which closes the `factory:production` issue.
- Main moved after the green suite (head ≠ state.sha): the suite runs again, nothing tagged.
- Job `deploy` (code job, `runs-on: vars.FACTORY_RUNS_ON`, checkout the tag, `persist-credentials: false`, no secret, env `FACTORY_VERSION`, runs `bash -c "$CMD" -- "$FACTORY_VERSION"` with `CMD` read from the default branch's `factory.config.json`, timeout `checksMinutes`); job `deploy-report` (key job, `relay.mjs deploy-report --version --result`): green → release goes on (live check or end); red → `endRelease` failed, nothing rolled back, an urgent bug card.
- `rollbackRelease` (only with `liveCheck`): resets `production` to the previous tag; with a deploy command, no reset, the urgent card only.
- `retirePreprod()` on each tick, while branch `preprod` exists: `mergeBranchesSettling(gh, def, 'preprod', 'chore(factory): bring preprod into main (#790)', { prefer: def })` → open PRs based on `preprod` moved to `def` (`setPrBase`) → `gh.deleteBranch('preprod')` (new in `scripts/lib/github.mjs`: `DELETE /repos/{repo}/git/refs/heads/<name>`, 404/422 ignored; also in the fake GitHub of `test/sim/world.mjs`). A `MergeConflict` → one card (state ref `preprod-retired`) « Ramener preprod dans main » for the agent, and stop. Every step is replayable: the branch is deleted last.
- Panel: dialog always shows the version field (hint « Dernière version : … » from the last `v*` tag or the CHANGELOG); changelog read on the default branch; « Mise en production externe » line gone; switching to `approval` creates nothing.

- [ ] **Step 1: Failing tests** — `relay-delivery.test.mjs`: « approval merges into main and labels the change »; « release with a green suite on head: changelog cut, tag v1.2.0, production fast-forwarded, issue closed with factory:production »; « release without green suite starts it and tags nothing »; « main moved while the suite ran: the suite runs again, nothing is tagged »; « a deploy command gets the version, production branch untouched »; « a red deploy ends the release failed and opens one urgent card »; « liveCheck off: no prod-check dispatch after a merge »; « preprod is merged into main, its open PRs retargeted, then deleted »; « a preprod conflict opens one card and deletes nothing ». `relay-chaos.test.mjs`: passages « a release on approval » and « preprod retired ». `panel-production.test.mjs`: no `external`. `journal-check.test.mjs`: message without preprod. Delete preprod/external cases from `relay.test.mjs`, `merge-generated.test.mjs` (keep the tests of `mergeBranchesSettling` itself), `changelog.test.mjs`.
- [ ] **Step 2: Run** `node --test test/relay-delivery.test.mjs test/relay-chaos.test.mjs test/panel-production.test.mjs test/journal-check.test.mjs` — FAIL.
- [ ] **Step 3: Implement**; `grep -rn preprod scripts agent panel .github` returns only `machine-suites`, `merge-guard.mjs` regex and the `retirePreprod` code.
- [ ] **Step 4: Run** `npm test`; e2e release, phone-release, production-gap at 320–390 px.
- [ ] **Step 5: Commit** — `feat: release on main with a tag, « Externe » and preprod removed (#790)`

### Task 5: Sensitive project

**Files:** `panel/screen-rules.mjs` (switch in « Mise en production »), `scripts/relay/launches.mjs` l.49 (payload `sensitive: true` only when on), `agent/AGENT.md` (payload line + l.19, l.42), `agent/stages/sensitive.md`, `build.md`, `bugfix.md`, `acceptance-fix.md`, `resume.md`, `code-review.md`, `audit.md` l.16, `grilling.md`, `spec.md`. Tests: `test/scope-check.test.mjs`, `test/single-review.test.mjs`, `test/instructions-size.test.mjs`, `test/relay-models.test.mjs` (payload), new `test/sensitive-rule.test.mjs`, `e2e/project-commands.e2e.mjs` (switch).

**What the text says:** sensitive.md title « Guide : projet sensible ». It applies when the payload has `sensitive: true` **and** the change touches money, orders (commandes), or secrets; personal data stays in the security review's list. Every « sujet sensible ou ordres de bourse » in common stages becomes « Projet sensible (`sensitive` dans le payload) et changement qui touche à l'argent, aux commandes ou aux secrets : suis `.factory/stages/sensitive.md` ». The scope check, security review, review rounds and « Portée non prouvée » keep their wording otherwise (only « ordres de bourse » → « commandes », « Aucun réglage par projet » removed). Panel switch `sensitive` « Projet sensible (argent, commandes, données personnelles, secrets) », hint « Mise en production sur votre accord, suite complète verte sur la version exacte avant toute mise en ligne, revue de sécurité des changements qui y touchent. La suite complète du projet doit chercher les secrets et les failles de l'image. »; on → radios disabled, « Sur mon accord » checked.

- [ ] **Step 1: Failing tests** — `sensitive-rule.test.mjs`: « no common instruction says bourse » (`grep -i bourse` over `agent/AGENT.md agent/stages/*.md agent/scripts/*.mjs` is empty); « build, bugfix, acceptance-fix, resume send to sensitive.md only for a sensitive project touching money, orders or secrets »; « sensitive.md states the payload condition ». `relay-models.test.mjs`: « a sensitive project's payload carries sensitive: true; others carry no such field ». Update `scope-check.test.mjs` / `single-review.test.mjs` phrases.
- [ ] **Step 2: Run** `node --test test/sensitive-rule.test.mjs test/scope-check.test.mjs test/single-review.test.mjs test/relay-models.test.mjs` — FAIL.
- [ ] **Step 3: Implement**; instructions total stays < 1 000 lines (`cat agent/AGENT.md agent/stages/*.md | wc -l`).
- [ ] **Step 4: Run** `npm test` — green.
- [ ] **Step 5: Commit** — `feat: « Projet sensible » switch replaces the stock-order rules (#790)`

### Task 6: Docs and PR notes

**Files:** `GLOSSARY.md` (« Suite complète », « Projet sensible », « Commandes du projet »; « Toucher aux ordres de bourse », preprod, « Externe », « Fichiers sans effet » retired), `PRODUCT.md` l.33, `DESIGN.md` (header: suite line and button; release dialog), `README.md`, `CLAUDE.md` « Pièges connus » unchanged, new `docs/adr/0063-une-branche-deux-modes-de-mise-en-production-et-une-suite-complete.md`.

- [ ] **Step 1:** write them; `npm test` (doc tests such as `flaky-docs`, `changelog-entry-rule`, `merge-guard-rule` adapted where they quote preprod).
- [ ] **Step 2: Commit** — `docs: controls and release simplified (#790)`

## Decisions taken (ambiguities)

- « No second pass on main » also covers the factory itself: `test.yml` loses `push: main`; `stable.yml` still runs the tests before promoting (that is its full suite).
- The re-run of green checks on a moved base (#706, #779) is deleted with `noEffectPaths`/`checksReadDocs`: a conflict still sends the branch update, which is a new code version.
- `commands.quick` replaces only typecheck/lint/test/build; audit, CLAUDE.md, a11y, e2e and extra checks keep their switches.
- The deploy command runs only in « Sur mon accord » (in « Automatique » the host deploys `main`); it gets no GitHub secret: its credentials live on the project's runner.
- The full suite verdict of the release's parent commit covers the changelog cut commit (it only changes changelog files).
- Item 6 (4): the factory runs no secret or image scanner itself; the panel hint says the project's full-suite command must.

## PR notes (for the final summary)

`git diff --shortstat origin/main...HEAD`. Settings added: `commands.quick/full/deploy`, `sensitive`, `checks.claudeMd/preview/liveCheck`. Settings removed: `production: "external"` (read as approval), `noEffectPaths`, `checksReadDocs`. Labels: none added, none removed (`factory:production` kept as the deploy signal). Branch removed: `preprod` (merged once). Expected duration: one checks pass per PR instead of up to two (re-run on a moved base), no preview wait or live-site check by default, no a11y/e2e on each PR (moved to the full suite).
