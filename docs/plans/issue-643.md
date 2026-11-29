# Modes, « Se passer de Fable », effort « Très élevé » et « Revues allégées » (#643) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (medium request: one `code` agent runs the whole plan in one go, TDD). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** in « Réglages généraux », a « Mode » list (Économe, Compromis, Poussé, or « Personnalisé » shown when nothing matches) fills the engine and effort of the five roles, a « Se passer de Fable » button swaps Fable for Opus one effort step higher, the effort « Très élevé » (`xhigh`) is offered and accepted end to end, and the checkbox « Mode économe » becomes « Revues allégées » (label only).

**Architecture:** the pure logic lives in `scripts/lib/models.mjs` (already shared by the relay and the panel, served as `/models.mjs` by `e2e/fixture.mjs` and stamped by `scripts/stamp-panel.mjs`: no new served file). The mode is never saved: the panel derives it from the lists on the page with `modeOf`. The saved `settings.json` shape is unchanged (`models`, `efforts` non-default only, `economy`); `xhigh` simply becomes a valid effort, so the relay payload carries it and `max` still falls back to the role default. Agent rules live in `agent/` (source of `.factory/`, synced by the bot after merge: never touch `.factory/` nor run `scripts/sync.mjs` on this repo).

**Tech Stack:** plain JavaScript (Node 22 + browser modules), no dependency, `node --test`, Playwright e2e, axe-core a11y.

**Spec:** issue #643, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 643`); decisions `docs/adr/0033-…`, `0034-…`, `0035-…`; glossary « Mode », « Se passer de Fable », « Niveau d'effort », « Revues allégées » (already merged in #646, nothing to add). Previous delivery: `docs/plans/issue-630.md`.

## Global Constraints

- Grid, exact (model / effort):
  | Rôle | Économe | Compromis | Poussé |
  | plan | opus high | fable medium | fable high |
  | code | sonnet high | opus medium | opus high |
  | review | opus medium | fable medium | fable high |
  | audit | sonnet high | opus medium | opus high |
  | simple | haiku low | sonnet low | sonnet low |
- Effort levels, in order: `Faible`=`low`, `Moyen`=`medium`, `Élevé`=`high`, `Très élevé`=`xhigh`, for every role and every engine. `max` is never offered nor accepted (falls back to the role default).
- « Se passer de Fable »: each role on `fable` → `opus` with effort `low→medium`, `medium→high`, `high→xhigh`, `xhigh→xhigh`. Other roles untouched. Never `max`.
- A mode or the button changes only the five engines and efforts on the page: never the « Revues allégées » checkbox nor « Machine des tâches »; nothing is written before « Enregistrer ».
- « Personnalisé » is not selectable; shown only when the page's lists match no mode. Defaults of a new install unchanged (they match no mode → « Personnalisé »); saved settings kept as they are.
- Exact copy: list label « Mode »; button « Se passer de Fable »; its grey phrase « Remplace Fable par Opus, un cran d'effort plus haut »; checkbox « Revues allégées » with grey phrase « Petites demandes : relecture finale en effort moyen au plus. 2ᵉ et 3ᵉ relectures limitées aux corrections. » (through `frenchSpaces`); « Consommation » filter « Revues allégées » (Tous, Allumé, Éteint); effort label in the table « très élevé » (e.g. « Opus · très élevé »).
- The technical field `economy` (payload, `settings.json`, usage records, `usage.economy`, ids `#economy`, `#usage-economy`) keeps its name.
- e2e: one new file `e2e/modes.e2e.mjs`, one test per criterion of the spec's « Comment vérifier », named in French with its words.
- Owner-facing text in French; code, commits, technical PR part in English. Commit with `git add <files> .factory/journal` (never `git add -A`). `npm ci` once before the first e2e run.
- Commands: `npm test`; e2e `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/<file>` and `… npm run test:e2e`; `… npm run test:a11y`; `npm run lint`, `npm run typecheck`, `npm run build` before the PR.

## Review Focus

1. A saved `efforts.plan: 'xhigh'` is read back as « Très élevé » (and sent to runs), a hand-written `'max'` falls back to the default. → Task 1 tests.
2. The mode follows an engine change too, not only an effort change (Économe, then Revue switched to Fable → « Personnalisé »). → Task 2 unit test on `modeOf`.
3. Unreadable settings: the « Mode » list and « Se passer de Fable » are disabled like the other lists. → Task 3 e2e (extend the existing unreadable test).
4. A role already on Fable `xhigh` becomes Opus `xhigh`, never `max`; a button press with no Fable role is a no-op. → Task 2 unit test.
5. « Très élevé » is longer than « Élevé »: at 390 px the engine and effort lists still sit side by side without page overflow. → Task 3 runs the existing `à 390 px …` test of `e2e/mode-econome.e2e.mjs` and the phone criterion 11.

---

### Task 1: « Très élevé » accepted end to end, « max » refused

**Files:**
- Modify: `scripts/lib/models.mjs` (`EFFORT_LEVELS` and its comment, `roleEffort` comment)
- Modify: `agent/scripts/usage.mjs:33` (`EFFORTS` gains `'xhigh'`)
- Modify: `panel/consumption.mjs:27` (`EFFORT_NAMES` gains `xhigh: 'très élevé'`)
- Test: `test/models.test.mjs` (lines 64-71), `test/relay-models.test.mjs`, `test/usage.test.mjs`, `test/panel-consumption.test.mjs`

**Interfaces:**
- Produces: `EFFORT_LEVELS = [{ id: 'low', name: 'Faible' }, { id: 'medium', name: 'Moyen' }, { id: 'high', name: 'Élevé' }, { id: 'xhigh', name: 'Très élevé' }]`; `roleEffort` unchanged in code (it already accepts any `EFFORT_LEVELS` id).

- [ ] **Step 1: Update / write the failing tests:**
  - `test/models.test.mjs`: rename `'an effort that is not low, medium or high …'` to `'an effort that is not one of the four levels falls back to the role default'`, values `['max', 3, null, 'Moyen', 'Très élevé']`; new `test('xhigh is a saved effort like the others')`: `roleEffort({ efforts: { code: 'xhigh' } }, 'code') === 'xhigh'`; `'three effort levels …'` becomes `test('four effort levels: Faible, Moyen, Élevé, Très élevé')` with the array above.
  - `test/relay-models.test.mjs`, in the runner loop: `test(`${runner}: the payload carries a very high effort and never max`)`: settings `b64({ efforts: { plan: 'xhigh', review: 'max' } })` → `models.plan` deep-equals `{ model: 'fable', effort: 'xhigh' }`, `models.review` deep-equals `{ model: 'fable', effort: 'high' }`.
  - `test/usage.test.mjs`: `test('a sub-agent run at xhigh keeps its effort in the record')` (same technique as `a run launched in economy mode records it`: in the copied `session-1.jsonl`, replace the first `"effort":"medium"` by `"effort":"xhigh"`) → the dry-run record holds an entry with `effort === 'xhigh'`; the same with `"max"` → no entry has `'max'` (it reads `null`).
  - `test/panel-consumption.test.mjs`: `test('a very high effort reads « très élevé »')`: the row label of `{ family: 'opus', effort: 'xhigh' }` is `'Opus · très élevé'`.
- [ ] **Step 2: Run** `npm test` → the new tests FAIL.
- [ ] **Step 3: Implement** the three one-line changes; comment of `EFFORT_LEVELS`: « four levels (issues #630, #643); max, the costliest, is never offered (docs/adr/0035) ».
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(models): accept the xhigh effort, never max`.

### Task 2: Mode grid, mode detection, « Se passer de Fable »

**Files:**
- Modify: `scripts/lib/models.mjs` (after `resolveModels`)
- Test: `test/models.test.mjs`

**Interfaces:**
- Produces (pure, `models` and `efforts` are `{ <role>: id }` for the five roles, as the panel's `general.models` / `general.efforts`):
  - `MODES = [{ id: 'econome', name: 'Économe', grid }, { id: 'compromis', name: 'Compromis', grid }, { id: 'pousse', name: 'Poussé', grid }]`, `grid = { plan: { model, effort }, code, review, audit, simple }` from the Global Constraints table.
  - `modeOf(models, efforts) -> 'econome'|'compromis'|'pousse'|null`: the mode whose grid matches all five roles exactly, else `null`.
  - `hasFable(models) -> boolean`.
  - `withoutFable(models, efforts) -> { models, efforts }`: new objects, Fable roles → `opus` one step higher (`xhigh` stays `xhigh`), the others copied.

- [ ] **Step 1: Failing tests** in `test/models.test.mjs` (helper `split(grid)` → `{ models, efforts }`):
  - `test('the three modes fill the five roles with the grid of the spec')`: `MODES.map((m) => m.name)` = `['Économe', 'Compromis', 'Poussé']`; `MODES[0].grid` deep-equals `{ plan: { model: 'opus', effort: 'high' }, code: { model: 'sonnet', effort: 'high' }, review: { model: 'opus', effort: 'medium' }, audit: { model: 'sonnet', effort: 'high' }, simple: { model: 'haiku', effort: 'low' } }`, same for Compromis and Poussé.
  - `test('a mode is recognised only when all five roles match its grid')`: each `split(MODES[i].grid)` → its id; the defaults (`resolveModels(null)` split) → `null`; Économe with `efforts.code = 'medium'` → `null`; Économe with `models.review = 'fable'` → `null`.
  - `test('without Fable: each Fable role goes to Opus one effort step higher, never max')`: Fable `low/medium/high/xhigh` → Opus `medium/high/xhigh/xhigh`; from Poussé: plan and review → `{ opus, xhigh }`, code/audit/simple unchanged, `modeOf` of the result `null`, `hasFable` of it `false`; from Compromis: plan and review → `{ opus, high }`; the inputs are not mutated.
  - `test('without Fable changes nothing when no role is on Fable')`: from Économe the result deep-equals the input, `hasFable` is `false`.
- [ ] **Step 2: Run** `node --test test/models.test.mjs` → FAIL (`MODES` undefined).
- [ ] **Step 3: Implement** the four exports.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(models): modes Économe, Compromis, Poussé and the without-Fable swap`.

### Task 3: « Réglages généraux »: « Mode », « Se passer de Fable », « Revues allégées »

**Files:**
- Modify: `panel/screen-general.mjs` (`renderGeneral`; imports `MODES`, `modeOf`, `hasFable`, `withoutFable`)
- Modify: `panel/style.css` (near `.model-row`, line ~737)
- Modify: `DESIGN.md:232-238` (section « Réglages généraux (page à part) »)
- Create: `e2e/modes.e2e.mjs` (helpers copied from `e2e/mode-econome.e2e.mjs`: `decode`, `settingsPuts`, `openPage`, `ROLES`, `save`)
- Modify (tests to update): `e2e/mode-econome.e2e.mjs` (effort options gain `'Très élevé'`; checkbox name `'Revues allégées'`; replace the test `le Mode économe n a pas de phrase d aide sous sa case` by nothing, criterion 8 covers it; extend `des réglages illisibles …` with `#mode` and the button disabled)

**Interfaces:**
- Consumes: Task 2 exports, `EFFORT_LEVELS` (Task 1).
- Produces: ids `#mode` (select), `#without-fable` (button), `#without-fable-help`, `#economy-help`. Saved file shape unchanged.

UI decisions:
- First row of the « Modèles » fieldset, before the five roles: `div.row.mode-row` with `<label for="mode">Mode</label>`, then `select#mode` (options `MODES`, value = id; when `modeOf(general.models, general.efforts)` is `null`, a first `<option value="custom" disabled selected>Personnalisé</option>`, absent otherwise), then `button#without-fable` (`type="button"`, class `secondary small`, `aria-describedby="without-fable-help"`, disabled when `general.unreadable || !hasFable(general.models)`), then `p#without-fable-help` (grey). `#mode` disabled when unreadable.
- `#mode` change: copy the chosen grid into `general.models` / `general.efforts`, `renderGeneral()`. Button: `Object.assign(general, withoutFable(general.models, general.efforts))`, `renderGeneral()`. Neither touches `general.economy` nor `general.machine`.
- Checkbox label « Revues allégées », `aria-describedby="economy-help"`, `p#economy-help` grey under it (exact copy in Global Constraints).
- CSS: `#mode` like `.model-row select` (`max-width: 420px`), full width on phone; button and phrase stacked just under the list.
- `DESIGN.md`: « Modèles » starts with the « Mode » list (Économe, Compromis, Poussé; « Personnalisé » shown when nothing matches), the discreet « Se passer de Fable » button and its grey phrase just under it; the effort list reads Faible, Moyen, Élevé, Très élevé; the closing checkbox line is « Revues allégées » **with** its grey phrase (replace « sans phrase d'aide »); « Libellés et explications » names those two grey phrases as the only help besides the role helps; « Sur téléphone »: « Mode » full width, button and phrase under it.

- [ ] **Step 1: Failing e2e** in `e2e/modes.e2e.mjs`:
  - `test('le bloc Modèles commence par la liste Mode ; avec des réglages hors grille elle affiche Personnalisé')`: first `select` of `#general fieldset` has id `mode`; `getByRole('combobox', { name: 'Mode', exact: true })` exists; `#mode option:checked` text `'Personnalisé'`; enabled options `['Économe', 'Compromis', 'Poussé']`.
  - `test('choisir Économe règle les cinq rôles, enregistré puis rechargé il reste Économe')`: fixture `{ machine: 'dev-server' }`; select « Économe » → `#model-<r>` / `#effort-<r>` equal the Économe column, « Modifications non enregistrées » visible; save → `decode(put)` deep-equals `{ machine: 'dev-server', models: { plan: 'opus', code: 'sonnet', review: 'opus', audit: 'sonnet', simple: 'haiku' }, efforts: { code: 'high', review: 'medium' }, economy: true }` (non-default entries only); reopen with that file → `#mode option:checked` is « Économe ».
  - `test('changer l effort d un rôle affiche Personnalisé, le remettre affiche Économe')`.
  - `test('sur Économe le bouton Se passer de Fable est grisé')`.
  - `test('Poussé puis Se passer de Fable : plan et revue passent sur Opus Très élevé, le reste ne bouge pas')`: plan and review `opus`/`xhigh`, code/audit `opus`/`high`, simple `sonnet`/`low`; `#mode` shows « Personnalisé »; button disabled.
  - `test('Compromis puis Se passer de Fable : plan et revue passent sur Opus Élevé')`.
  - `test('la liste Effort propose Faible, Moyen, Élevé, Très élevé et rien au-delà')`: for each role, option texts exactly those four, values `['low', 'medium', 'high', 'xhigh']`.
  - `test('la case Revues allégées a sa phrase et ne bouge pas quand on choisit un mode')`: checkbox « Revues allégées » described by the exact phrase (`#economy-help` text); uncheck, choose « Poussé » → still unchecked; check, choose « Économe » → still checked.
  - `test('sur téléphone une seule colonne, la liste Mode pleine largeur, bouton et phrase dessous')`: 390 × 900, open through « Plus »; `scrollWidth <= 390`; `#mode` width ≥ fieldset content width − 2; `#without-fable` top ≥ `#mode` bottom and `#without-fable-help` top ≥ button bottom.
- [ ] **Step 2: Run** `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/modes.e2e.mjs` → FAIL (no `#mode`).
- [ ] **Step 3: Implement** the render, handlers and CSS, then `DESIGN.md`.
- [ ] **Step 4: Update** `e2e/mode-econome.e2e.mjs` as listed under Files, then run `… node --test e2e/modes.e2e.mjs e2e/mode-econome.e2e.mjs e2e/general-settings.e2e.mjs` and `… npm run test:a11y` → PASS.
- [ ] **Step 5: Commit** `feat(panel): mode list, without-Fable button and Revues allégées in the general settings`.

### Task 4: « Consommation »: the filter is « Revues allégées »

**Files:**
- Modify: `panel/screen-usage.mjs:276` (label only; ids and `usage.economy` unchanged; line 20 comment)
- Modify: `DESIGN.md:242` (« Période », « Taille » et « Revues allégées »)
- Test: `e2e/modes.e2e.mjs`, `e2e/mode-econome.e2e.mjs:120-136` (combobox name `'Revues allégées'`)

- [ ] **Step 1: Failing e2e** `test('sur la page Consommation la troisième liste est Revues allégées et filtre comme avant')` in `e2e/modes.e2e.mjs`: usage data built like the « Consommation » test of `e2e/mode-econome.e2e.mjs` (one recent run `economy: true`, Fable `final-review` `medium`; one without the field, Opus `final-review` `xhigh`); the third combobox is « Revues allégées » with `['Tous', 'Allumé', 'Éteint']`; « Allumé » shows only `Fable · moyen`, « Éteint » only `Opus · très élevé`, « Tous » both.
- [ ] **Step 2: Run** it → FAIL.
- [ ] **Step 3: Implement** the label and the `DESIGN.md` line; update the old test's combobox name.
- [ ] **Step 4: Run** `… node --test e2e/modes.e2e.mjs e2e/mode-econome.e2e.mjs e2e/usage.e2e.mjs` → PASS.
- [ ] **Step 5: Commit** `feat(usage): the economy filter reads Revues allégées`.

### Task 5: Agent instructions: `xhigh` allowed when chosen, `max` never; « Revues allégées »

**Files:**
- Modify: `agent/AGENT.md` (« Modèles par rôle »: effort list line 83, rule line 104, paragraph `**Mode économe.**` line 105)
- Modify: `agent/stages/code-review.md:65-68`, `agent/stages/build.md:119-120`
- Test: `test/model-grid.test.mjs:18`, `test/economy-instructions.test.mjs`

- [ ] **Step 1: Update the tests first:**
  - `test/model-grid.test.mjs`: replace `/jamais `xhigh` ni `max`/i` by `/`xhigh` seulement quand le propriétaire l'a choisi/` and `/jamais `max`/`.
  - `test/economy-instructions.test.mjs`: slice on `'**Revues allégées.**'`; `/Sans ce champ[^.]*revues allégées éteintes/i`; `step5` matches `/revues allégées/i`; the « Les tours » bullet matches `/\*\*Revues allégées\*\*/`; new `test('the Revues allégées cap brings high and xhigh down to medium')`: both the AGENT.md paragraph and « Les tours » match `/`high` ou `xhigh` devient `medium`/`; `assert.ok(!/mode économe/i.test(agent + review + build))`; first test also matches `/`low`, `medium`, `high`, `xhigh`/`.
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Write the instructions** (French, lines ≤ 120 chars): effort list « (`low`, `medium`, `high`, `xhigh`) »; rule « Tout ce qui n'est pas listé : rôle `code`. `xhigh` seulement quand le propriétaire l'a choisi pour ce rôle (il arrive alors dans `models.<rôle>.effort`), jamais `max`. »; rename the paragraph to `**Revues allégées.**` (« la case « Revues allégées » des réglages généraux », payload field still `"economy"`, « sans ce champ : revues allégées éteintes »), cap wording « `medium` au plus (`high` ou `xhigh` devient `medium`, `low` reste `low`) »; same rename and cap wording in `code-review.md` « Les tours » and `build.md` step 5. Keep every other phrase the existing tests check.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(agent): allow the owner's xhigh effort, never max; Revues allégées`.

### Task 6: Whole check

- [ ] **Step 1: Run** `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:e2e`, `… npm run test:a11y` → all PASS (`e2e/general-settings.e2e.mjs`, `e2e/machine.e2e.mjs` expected objects need no change: the saved shape is the same).
- [ ] **Step 2: Grep** `grep -rn "Mode économe" panel/ agent/ DESIGN.md` → nothing left (glossary keeps it only under « À éviter »).
