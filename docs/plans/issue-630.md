# Mode économe, effort réglable et skills inutiles écartées (#630) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (medium request: one `code` agent runs the whole plan in one go). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an « Effort » list per role and a « Mode économe » checkbox in « Réglages généraux », carried to every run in its payload, applied by the agent instructions, recorded by the usage note and filterable on « Consommation »; the generic account skills are switched off in every project's Claude Code settings.

**Architecture:** the saved settings (`settings.json`, branch `factory-runners` of phoibe/factory) gain `efforts: { <role>: 'low'|'medium'|'high' }` (non-defaults only) and `economy: boolean`. `scripts/lib/models.mjs` (shared by the relay and the panel) resolves them; the relay puts `models.<role>.effort` and a new `economy` boolean in the payload. The rules live in `agent/` (source of `.factory/`, synced by the bot after merge: never touch `.factory/` nor run `scripts/sync.mjs` on this repo). `usage.mjs` records `economy` per run; the panel filters on it. `scripts/sync.mjs` adds `enabledPlugins` / `skillOverrides` to each project's `.claude/settings.json`.

**Tech Stack:** plain JavaScript (Node 22 + browser modules), no dependency, `node --test`, Playwright e2e, axe-core a11y.

**Spec:** issue #630, « Spec (version 1) » (`node .factory/scripts/thread.mjs 630`); decisions `docs/adr/0027`, `docs/adr/0028`; glossary « Niveau d'effort », « Mode économe ». Previous delivery: `docs/specs/628-reduire-et-mesurer-la-consommation-de-tokens-de-la-factory.md`.

## Global Constraints

- Three effort levels only, labels and values: `Faible` = `low`, `Moyen` = `medium`, `Élevé` = `high`. Never `xhigh` nor `max` (a saved one falls back to the role default).
- Default efforts = today's: plan `high`, code `medium`, review `high`, audit `high`, simple `low`.
- « Mode économe » is global (all projects), **on** when nothing is saved; saved with the existing « Enregistrer » bar, applies from the next launch.
- Economy mode does only this: small feature → final review effort capped at `medium` (`low` stays `low`), same `models.review.model`; review rounds 2 and 3 re-read only the fixes and what they touch, effort capped the same way. Still 3 rounds at most. First final review of medium/large features and of bugs, upstream phase, audit: unchanged. Mode off or field absent: unchanged.
- Usage records written before this delivery (no `economy` field) count as « Éteint ».
- e2e: one new file `e2e/mode-econome.e2e.mjs`, one test per browser-checkable criterion, named in French with the criterion's words.
- Owner-facing text in French; code, commits, technical PR part in English. Commit with `git add <files> .factory/journal` (never `git add -A`).

## Review Focus

1. Effort reset to its default after a non-default save: the stale `efforts.<role>` must disappear from the branch (writeGeneral spreads the fresh file, so `efforts` and `economy` are always written). → Task 2 test.
2. `settings.json` from before this delivery (no `efforts`, no `economy`), or garbage values (`'xhigh'`, `'max'`, `3`, `economy: 'no'`): today's efforts and economy **on**. → Task 1 test.
3. Unreadable settings in the panel: the effort lists and the checkbox are disabled, never filled with defaults. → Task 2 e2e.
4. Old usage records without `economy` are « Éteint », and the « Mode économe » filter combines with « Taille » and « Période ». → Task 4 test.
5. A project `.claude/settings.json` with the owner's own `enabledPlugins` / `skillOverrides` / `permissions`: kept, the factory keys added. → Task 5 test.

---

### Task 1: Efforts and economy resolved, carried in the payload

**Files:**
- Modify: `scripts/lib/models.mjs` (MODEL_ROLES comment, `resolveModels`)
- Modify: `scripts/relay/launches.mjs:44` (payload)
- Test: `test/models.test.mjs`, `test/relay-models.test.mjs`

**Interfaces:**
- Produces (from `scripts/lib/models.mjs`, also served to the panel):
  - `EFFORT_LEVELS = [{ id: 'low', name: 'Faible' }, { id: 'medium', name: 'Moyen' }, { id: 'high', name: 'Élevé' }]`
  - `roleEffort(raw, roleId) -> 'low'|'medium'|'high'`: `raw.efforts[roleId]` when it is one of the three ids, else `MODEL_ROLES[..].effort` (the default, field name kept).
  - `economyOn(raw) -> boolean`: `false` only when `raw.economy === false`; `true` otherwise (null, missing, garbage).
  - `resolveModels(raw, families)` now returns `effort: roleEffort(raw, r.id)`.
  - Payload: `{ …, models: resolveModels(settings), economy: economyOn(settings), … }`.

- [ ] **Step 1: Failing tests** in `test/models.test.mjs`:
  - `test('a saved effort is used for its role, the others keep theirs')`: `resolveModels({ efforts: { review: 'medium', simple: 'high' } })` deep-equals `defaults` with `review.effort: 'medium'`, `simple.effort: 'high'`.
  - `test('an effort that is not low, medium or high falls back to the role default')`: for each of `'xhigh'`, `'max'`, `3`, `null`, `'Moyen'`: `roleEffort({ efforts: { plan: v } }, 'plan') === 'high'`; `roleEffort({ efforts: 'x' }, 'code') === 'medium'`.
  - `test('three effort levels: Faible, Moyen, Élevé')`: `EFFORT_LEVELS` deep-equals the array above.
  - `test('economy mode is on unless saved off')`: `economyOn` is `true` for `null`, `{}`, `{ economy: true }`, `{ economy: 'no' }`, `'garbage'`; `false` for `{ economy: false }`.
  In `test/relay-models.test.mjs`, inside the runner loop:
  - `test(`${runner}: the payload carries the saved efforts and economy mode`)`: settings `b64({ efforts: { review: 'low' }, economy: false })` → `models.review` deep-equals `{ model: 'fable', effort: 'low' }`, `payload().economy === false`.
  - extend the « a failing read / a missing file / bad JSON » test: `payload().economy === true`.
- [ ] **Step 2: Run** `npm test` → the new tests FAIL (`roleEffort is not a function`, `economy` undefined).
- [ ] **Step 3: Implement** the three exports and the payload field; update the MODEL_ROLES comment (`effort` is now the default effort, not fixed).
- [ ] **Step 4: Run** `npm test` → PASS (all existing `defaults` assertions still hold).
- [ ] **Step 5: Commit** `feat(models): effort per role and economy mode in the payload`.

### Task 2: « Réglages généraux »: Effort lists and « Mode économe »

**Files:**
- Modify: `panel/screen-general.mjs` (state `general`, `generalValue`, `generalFrom`, `renderGeneral`, `saveGeneral`, `writeGeneral`, `onReset`)
- Modify: `panel/style.css` (`.model-row`, around line 725)
- Modify: `DESIGN.md:232` (section « Réglages généraux (page à part) »)
- Create: `e2e/mode-econome.e2e.mjs`
- Modify (tests to update): `e2e/general-settings.e2e.mjs` (every `getByRole('combobox', { name: <role name> })`, including the `chosen` helper, gets `exact: true`; the expected object at line 62), `e2e/new-version-banner.e2e.mjs:204` (`exact: true`), `e2e/machine.e2e.mjs:83` (expected object)

**Interfaces:**
- Consumes: `EFFORT_LEVELS`, `roleEffort`, `economyOn` from `./models.mjs`.
- Produces: written file `{ ...fresh, machine, models, efforts, economy }` where `models` and `efforts` hold only the non-default entries (`{}` when none) and `economy` is always a boolean. Element ids: `effort-<role>` (select), `economy` (checkbox).

UI decisions:
- Each `.model-row` keeps name, help and the model select; the model select and a new effort select sit side by side in a `div.model-choice` (flex, wraps under each other on a phone). The effort select has a visible small label « Effort » above it and `aria-label` `Effort, <role name>` (starts with the visible label). Options: `EFFORT_LEVELS` names, in order Faible, Moyen, Élevé. Disabled when `general.unreadable`.
- After the five role rows and before the grey note, one checkbox row (existing `.row` checkbox pattern of « Paramètres »): checkbox `#economy`, label « Mode économe », grey help, exact copy: « Pour une petite demande, la relecture finale se fait à l'effort Moyen au plus, et les relectures 2 et 3 ne relisent que les corrections. Coupez-le si la qualité baisse. » (pass it through `frenchSpaces`). Disabled when unreadable.
- `DESIGN.md`: the « Modèles » block description says each line has its model list and, beside it, the « Effort » list (Faible, Moyen, Élevé), and that a « Mode économe » checkbox line with its grey help closes the block before the grey note.

- [ ] **Step 1: Failing e2e** in `e2e/mode-econome.e2e.mjs` (helpers copied from `general-settings.e2e.mjs`: `openPage`, `decode`):
  - `test('chaque type de tâche a une liste Effort réglée comme aujourd hui')`: values of `#effort-plan … #effort-simple` are `high, medium, high, high, low`; `#effort-code` options are `['Faible', 'Moyen', 'Élevé']`; `getByRole('combobox', { name: 'Effort, Revue', exact: true })` exists.
  - `test('un effort changé, enregistré puis rechargé est conservé')`: fixture `factoryFiles: { 'settings.json': { machine: 'dev-server' } }`; select `Faible` on `#effort-review`, « Enregistrer », toast « Réglages généraux enregistrés »; `decode(put)` deep-equals `{ machine: 'dev-server', models: {}, efforts: { review: 'low' }, economy: true }`; reopen with that saved file as fixture → `#effort-review` is `low`.
  - `test('un effort remis à sa valeur de départ disparaît des réglages enregistrés')`: fixture with `efforts: { review: 'low' }`; set `#effort-review` back to `Élevé`, save → `decode(put).efforts` deep-equals `{}`.
  - `test('l interrupteur Mode économe est allumé ; coupé, enregistré puis rechargé il reste coupé')`: checkbox « Mode économe » checked by default; uncheck → « Modifications non enregistrées »; save → `decode(put).economy === false`; reopen with `{ economy: false }` → unchecked.
  - `test('des réglages illisibles grisent les listes Effort et le Mode économe')`: same unreadable fixture as `general-settings.e2e.mjs:154` → the five effort selects and the checkbox are disabled.
  - `test('sur téléphone la ligne d un type de tâche ne déborde pas avec sa liste Effort')`: 390 px viewport, `document.documentElement.scrollWidth <= 390`.
- [ ] **Step 2: Run** `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/mode-econome.e2e.mjs` → FAIL (no `#effort-plan`).
- [ ] **Step 3: Implement** the state (`efforts`, `economy` in `general`, `generalValue`, `generalFrom` via `roleEffort` / `economyOn`, reset), the render, the save (`writeGeneral({ machine, models, efforts, economy })`), the CSS, then `DESIGN.md`.
- [ ] **Step 4: Update the existing tests** listed under Files (`exact: true`; expected objects gain `efforts: {}, economy: true`), then run `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:e2e` and `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:a11y` → PASS (the a11y run already covers `#general fieldset`).
- [ ] **Step 5: Commit** `feat(panel): effort per role and economy mode in the general settings`.

### Task 3: The agent applies economy mode

**Files:**
- Modify: `agent/AGENT.md` (« Modèles par rôle » paragraph and the table intro)
- Modify: `agent/stages/code-review.md` (« Les tours »)
- Modify: `agent/stages/build.md` (step 5)
- Create: `test/economy-instructions.test.mjs`

- [ ] **Step 1: Failing test** `test/economy-instructions.test.mjs` (read files like `test/model-grid.test.mjs`, whitespace collapsed):
  - `test('AGENT.md: the owner sets a model and an effort per role, and the payload carries economy')`: matches `/une famille de modèle et un effort/`, `/"economy": true/`, `/Sans ce champ[^.]*mode économe éteint/i`.
  - `test('AGENT.md: economy mode caps the final review of a small feature at medium, low stays low')`: the « Mode économe » paragraph matches `/petite/`, `/\[kind:final-review\]/`, `/`medium` au plus/`, `/`low` reste `low`/`, `/models\.review\.model/`.
  - `test('AGENT.md: economy mode never touches the first review of a medium or large feature, a bug, the upstream phase')`: matches `/moyenne ou grande/`, `/bug/`, `/phase amont/` inside that paragraph.
  - `test('code-review.md: in economy mode rounds 2 and 3 re-read only the fixes, at medium at most; off, every round re-reads the whole diff')`: « Les tours » section matches `/\[kind:review-round\]/`, `/ne relit que les corrections/`, `/`medium` au plus/`, `/tout le diff/`, and still `{{maxLoops}}`.
  - `test('build.md step 5 applies the cap to a small feature in economy mode')`: step 5 matches `/mode économe/i` and `/`medium` au plus/`.
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Write the instructions.** In `agent/AGENT.md`: intro becomes « … une famille de modèle et un effort (`low`, `medium`, `high`) pour chacun de 5 rôles … »; the table column stays the default effort; « jamais rien d'autre » gains « sauf le plafond du mode économe ». New paragraph right after the table rules:
  > **Mode économe.** Le payload a aussi `"economy": true` ou `false` (sans ce champ : mode économe éteint). Quand il vaut `true`, et seulement alors : pour une **petite** feature (`size=small`), la relecture finale (`[kind:final-review]`) reçoit `effort` = `medium` au plus (`low` reste `low`), toujours sur `models.review.model` ; chaque revue neuve après un tour (`[kind:review-round]`) suit la règle du mode économe de `stages/code-review.md`. La première relecture finale d'une feature moyenne ou grande et celle d'un bug, la phase amont, la review générale gardent `models.<rôle>.effort`. Toujours {{maxLoops}} tours au plus.

  In `code-review.md` « Les tours », a new bullet: in economy mode the new reviewer (`[kind:review-round]`) re-reads only the fixes of the round and the code they touch (callers, tests, data read or written), with `effort` = `models.review.effort`, `medium` au plus (`low` reste `low`); mode off or field absent: every new review re-reads tout le diff at `models.review.effort`. In `build.md` step 5, one sentence: mode économe allumé et petite feature → the final review gets `medium` au plus, as AGENT.md says.
- [ ] **Step 4: Run** `npm test` → PASS (`test/model-grid.test.mjs` still green: keep « chacun de 5 rôles », the table lines and « jamais `xhigh` ni `max` »).
- [ ] **Step 5: Commit** `feat(agent): economy mode rules for the final review and review rounds`.

### Task 4: Each run records its mode; « Consommation » filters on it

**Files:**
- Modify: `agent/scripts/journal.mjs:48` (`runFromPrompt`)
- Modify: `agent/scripts/usage.mjs` (`recordUsage`: record field; header comment)
- Modify: `panel/consumption.mjs:77` (`aggregate`)
- Modify: `panel/screen-usage.mjs` (state `fresh()`, filters at lines 271-273)
- Modify: `DESIGN.md:242` (three lists side by side)
- Test: `test/journal.test.mjs`, `test/usage.test.mjs`, `test/panel-consumption.test.mjs`, `e2e/mode-econome.e2e.mjs`

**Interfaces:**
- `runFromPrompt` adds `economy: true` only when the payload has `economy === true` (existing deep-equals stay valid).
- Run record gains `economy: boolean` (`first?.economy === true`).
- `aggregate(runs, { from, to, size = 'all', economy = 'all', cost })`: `'on'` keeps `r.economy === true`, `'off'` keeps the others (field missing included).
- Panel: `select('usage-economy', 'Mode économe', [['all', 'Tous'], ['on', 'Allumé'], ['off', 'Éteint']], usage.economy, …)` after « Taille »; `usage.economy` starts at `'all'`. `costBetween` (gauges) is unchanged.

- [ ] **Step 1: Failing tests:**
  - `test/journal.test.mjs`: `test('runFromPrompt notes economy mode only when the payload turns it on')`: `{"stage":"build","issue":5,"economy":true}` → `.economy === true`; with `false` or absent → no `economy` key.
  - `test/usage.test.mjs`: in the recordUsage test, `dry.run.economy === false` (fixture payload has none); new `test('a run launched in economy mode records it')`: copy the fixture into a temp projects dir, replace `"stage":"build"` by `"stage":"build","economy":true` in the copied `session-1.jsonl`, dry run → `run.economy === true`.
  - `test/panel-consumption.test.mjs`: `test('the economy filter: on keeps the economy runs, off keeps the others and the old records')`: runs `{ economy: true }`, `{ economy: false }`, `{}` with known tokens → `'on'` totals only the first, `'off'` the two others, `'all'` the three; with `size: 'small'` the two filters combine.
  - `e2e/mode-econome.e2e.mjs`: `test('sur la page Consommation la liste Mode économe filtre les lignes')`: usage data built like `e2e/usage.e2e.mjs` (`run`, `months`) with one recent run `economy: true` (a Fable `final-review` at `medium`) and one recent run without the field (a Fable `final-review` at `high`); the list « Mode économe » has options `['Tous', 'Allumé', 'Éteint']` and sits after « Taille »; « Allumé » shows the `Fable · moyen` Revue row only, « Éteint » the `Fable · élevé` one only, « Tous » both.
- [ ] **Step 2: Run** `npm test` and the e2e file → FAIL.
- [ ] **Step 3: Implement** the four changes and the DESIGN.md line.
- [ ] **Step 4: Run** `npm test` and `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/mode-econome.e2e.mjs e2e/usage.e2e.mjs` → PASS.
- [ ] **Step 5: Commit** `feat(usage): record and filter the economy mode of each run`.

### Task 5: Account skills switched off in every project's Claude Code settings

Evidence (Claude Code 2.1.332 in this cloud session, checked with `claude -p "/context"` in a scratch folder): a project `.claude/settings.json` with `"enabledPlugins": { "superpowers@synced": false }` removes the 15 `superpowers:*` skills (`claude plugin list` shows `superpowers@synced · × disabled`); `"skillOverrides": { "anthropic-skills:docx": "off" }` removes that account skill and keeps a project skill of the same bare name (`anthropic-skills:grilling` off, `.claude/skills/grilling` kept); a wildcard `anthropic-skills:*` does nothing; `syncClaudeAiSkills: false` is ignored in `.claude/settings.json` (its own description: « Not read from project settings ») but honored in user settings, `.claude/settings.local.json` and `--settings`.

**Files:**
- Modify: `scripts/sync.mjs` (new export next to `withJournalHook`, used at line 115)
- Test: `test/sync.test.mjs`

**Interfaces:**
- `ACCOUNT_SKILLS_OFF = ['artifact-emulator', 'built-in-browser', 'chrome-browser', 'computer-use', 'deep-research', 'docs', 'docx', 'google-workspace', 'grilling', 'import-memory', 'morning', 'pdf', 'pptx', 'skill-creator', 'xlsx']` (generic names only: never a personal skill name, the repos can be public).
- `withoutAccountSkills(settings) -> settings`: `enabledPlugins: { ...settings.enabledPlugins, 'superpowers@synced': false }`, `skillOverrides: { ...settings.skillOverrides, ...Object.fromEntries(ACCOUNT_SKILLS_OFF.map((n) => ['anthropic-skills:' + n, 'off'])) }`, everything else kept. Line 115 writes `withoutAccountSkills(withJournalHook(...))`.

- [ ] **Step 1: Failing tests** in `test/sync.test.mjs`:
  - `test('sync switches off the generic account plugin and skills in the project settings')`: after `sync`, `.claude/settings.json` has `enabledPlugins['superpowers@synced'] === false` and `skillOverrides['anthropic-skills:docx'] === 'off'`, one entry per `ACCOUNT_SKILLS_OFF` name, every key prefixed `anthropic-skills:`.
  - `test('the owner own plugins, overrides and permissions are kept')`: pre-existing `{ permissions: { allow: ['Bash(ls)'] }, enabledPlugins: { 'x@y': true }, skillOverrides: { mine: 'name-only' } }` → all three kept beside the factory keys; a second `sync` gives the same file (idempotent).
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement** `withoutAccountSkills` and the call.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(sync): switch off the generic account skills in project settings`.

### Finish

- [ ] Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, then `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:e2e` and `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 npm run test:a11y`: all green.
- [ ] **PR summary (owner, French), point 5 of « Comment vérifier »**: say both parts plainly. (1) Done by a factory setting, without touching the account: the generic skills module and the generic account skills (office files, browsers, documents…) are switched off in every project from the next factory update (after the merge for the factory itself, at « Déclarer stable » for the other projects). (2) The owner's personal skills cannot be named in the projects (their names would become public), so give the exact setting: in the cloud environment of the factory routine on claude.ai, add to its setup script `mkdir -p ~/.claude && [ -s ~/.claude/settings.json ] || printf '{"syncClaudeAiSkills": false}\n' > ~/.claude/settings.json`, warning that it removes every claude.ai skill from all sessions in that environment. Before writing that line, confirm from the Claude Code docs (claude-code-guide) that a cloud environment's setup script runs before Claude Code starts; if it cannot be confirmed, give instead: claude.ai → Paramètres → Capacités → turn off each personal skill (it also removes them from claude.ai chats). Also note that a routine serving several projects from their parent folder does not read the projects' settings, so there only the owner's setting works.
  - Superseded by #638 for routines started in a project folder: no manual setting is needed there any more; `scripts/sync.mjs` writes `"syncClaudeAiSkills": false` into each project's `.claude/settings.local.json` and the sync workflow commits it (ADR 0031). A routine serving several projects starts in their parent folder and does not read the projects' settings, so there only the owner's account or environment setting works.
