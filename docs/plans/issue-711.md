# « Qualité » block on the « Consommation » page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the « Consommation » page ends with a « Qualité » block that shows, for one project or all, week by week: the average number of review rounds per delivered request, the bugs opened, and the « Pièges connus » rules whose error came back.

**Architecture:** a pure module (`panel/quality.mjs`) turns raw GitHub answers (closed PRs, `factory:bug` issues, end notes) into 8 weekly rows; a small screen module (`panel/screen-quality.mjs`) reads GitHub per project, keeps its own state and draws the block; `panel/screen-usage.mjs` only starts the load and appends the block. The count of returned rules is not recorded anywhere today: the hunt now ends its PR summary with an invisible marker the panel reads.

**Tech Stack:** dependency-free ES modules, `node --test`, Playwright (`e2e/`, `a11y/`). No new dependency, no external service, no GraphQL (the panel has none).

**Spec:** issue #711, last `## Spec (version 1)` comment (`node .factory/scripts/thread.mjs 711`). `GLOSSARY.md` « Bloc « Qualité » », « Note de fin de demande », « Pièges connus ». `DESIGN.md` « Consommation (page à part) ».

## Decisions taken here

- **Weeks:** the 8 calendar weeks ending with the current one, Monday 00:00 local time, newest first (`QUALITY_WEEKS = 8`). Week starts are computed with `setDate`, never `7 * 24 h` (summer-time weeks).
- **Delivered request:** a merged PR whose head is `claude/issue-<n>-<suffix>` in the same repository (`head.repo.full_name === repo`), suffix not one of `hunt`, `review`, `ui`, `stack`, `foundation`, `adoption`, `revision` (the branches of the stages that are not requests; docs PRs are `claude/docs-<n>` and never match). Several PRs of one issue: one delivery, at the earliest `merged_at`.
- **Metric 1 (review rounds):** read from `docs/notes/<n>.md` on the project's default branch (written since #708). A file counts only if it holds the title `# Note de fin de demande`; rounds = the number in its `- Relecture : <N> tour` line, **1 when the note has no such line** (one review that asked for nothing — « Rien à signaler. »). A delivery with no note is not counted in the average. Weekly value = mean over the week's noted deliveries; « Tous les projets » = mean over all their noted deliveries (not a mean of means).
- **Metric 2 (bugs):** issues labelled `factory:bug` (not PRs), created in the week, whose `author_association` is `OWNER`, `MEMBER` or `COLLABORATOR` (the roles of `scripts/lib/trust.mjs`), without `factory:duplicate` / `factory:obsolete` / `factory:already-done`, and not an agent idea still to sort (body containing `<!-- factory-agent -->` without the `factory:kept` label). « After a delivery » is not tested bug by bug: a project with no delivery in the window shows the empty message instead of figures.
- **Metric 3 (returned rules):** nothing records it today. `agent/stages/audit.md` point 9 (shared by the hunt and the review générale) now ends the PR summary with `<!-- factory-rules-returned n=<N> -->`. The panel sums `n` over the PRs merged in the week (any branch). A week with no such PR is **empty**, not 0: the figure is only known when a hunt is merged. Hunts merged before this ships carry no marker and are not counted.
- **Empty cells:** rounds: no noted delivery that week. Bugs: no delivered request that week **and** no bug (a bug opened in a week without delivery is still shown). Rules: no marker that week.
- **« Not enough weeks » line:** shown while fewer than 4 of the 8 weeks have a rounds value (`ENOUGH_WEEKS = 4`).
- **Empty message:** selection (one project or all) with no delivered request in the 8 weeks, whether noted or not: one sentence in the dashed frame, no table, the picker stays.
- **Reads (budget, specs 491/563), per project, at each opening of the page:** (1) `cachedGet('/repos/<repo>/pulls?state=closed&sort=updated&direction=desc&per_page=100')` — the exact path the board already reads, so its ETag is shared; further pages (`&page=2`, `&page=3`, 3 at most) only while a page is full and its last PR's `updated_at` is inside the window; (2) `cachedGet('/repos/<repo>/issues?labels=factory%3Abug&state=all&since=<window start ISO>&per_page=100')`, one page (the window start only changes on Mondays, so the ETag holds all week); (3) `cachedGet('/repos/<repo>/contents/docs/notes')` (404 = no note); (4) one `api('/repos/<repo>/contents/docs/notes/<n>.md')` per note of a delivery in the window, **once per browser**: the rounds are kept by blob `sha` in `store` under `factory.quality.notes` (JSON `{ sha: rounds|null }`, at most 500 entries, oldest dropped). Projects 4 at a time (`mapLimit`), notes 4 at a time.
- **Loading:** the rest of the page renders without waiting for the block; the block says « Chargement… » meanwhile. A project whose reads fail is named in the block and left out; the others show.
- **Picker:** `<select id="quality-project">` labelled « Projet »: « Tous les projets » (value `all`, default) then each project by name (value = full name), same list as the page reads (`app.projects` + the factory). Changing it redraws only `#quality` and keeps the focus on the list.
- **Layout:** a framed block like « Mon forfait » (`fieldset.usage-plan.usage-quality`, legend `h2` « Qualité »), last on the page. Inside: the picker, then a plain table (`table.usage-table.quality-table`, no inner frame, no sideways scroll): 4 columns that fit a 360 px phone, headers wrap between words. Figures in mono like the page's other tables (`.fig`).
- **Copy (French, « vous », no explanation paragraph).** Fixed by the owner: the title « Qualité ». Chosen here: label « Projet », option « Tous les projets », column headers « Semaine du », « Allers-retours par demande », « Bugs ouverts », « Règles revenues », week label = the Monday as `toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })`, empty message « Aucune demande livrée ces 8 dernières semaines. », not-enough line (grey, 13 px) « Les demandes livrées avant les notes de fin de demande ne sont pas comptées. », unreadable project « La qualité de <nom> n'a pas pu être lue. » (`machine-status warn`). The average is printed with one decimal and a comma (`1,5`; `2` stays `2`).

## Global Constraints

- Edit `agent/` for instructions; never `.factory/` nor `.claude/skills/`.
- Dependency-free JS; code, comments and commits in English; on-screen texts in French. Words of `GLOSSARY.md` only (« allers-retours », « Pièges connus », « note de fin de demande »; never « mesures », « indicateurs », « statistiques »).
- No new tab; the rest of the page keeps counting every project whatever the block's picker says.
- Tests never depend on the exact wording of a message (only the owner-fixed title « Qualité » and structure: ids, roles, cell positions); no fixed sleep: wait for the expected state (`waitFor`, `expect.poll`-style loops with a generous limit).
- No `CHANGELOG` in this repository: no changelog entry. `GLOSSARY.md` already has « Bloc « Qualité » »; no ADR in this PR (the docs run writes them on `claude/docs-711`). `STACK.md` unchanged.
- `DESIGN.md`: the layout is not new; complete « Consommation (page à part) » (Task 3).
- Before the PR: `npm run typecheck && npm run lint && npm test && npm run build && npm run test:a11y && npm run test:e2e`.

## Review Focus

1. A request delivered by two PRs (the delivery, then a later fix on the same issue) is one delivery, in the week of the first merge (Task 1).
2. A file of `docs/notes/` that is not an end note (a README, a note without its title, an unreadable one) is ignored and never prints `NaN` (Task 1, Task 3).
3. One project whose reads fail (500, rate limit) does not empty the block: the others show and the block names it (Task 3).
4. A closed-unmerged PR, or one from a fork with a `claude/issue-…` head, is not a delivery (Task 1).
5. A week containing a clock change still starts on Monday 00:00 and the 8 weeks stay distinct (Task 1).

---

### Task 1: weekly figures, pure (`panel/quality.mjs`)

**Files:**
- Create: `panel/quality.mjs`
- Test: `test/panel-quality.test.mjs` (model: `test/panel-consumption.test.mjs`)

**Interfaces (produces):**
- `QUALITY_WEEKS = 8`, `ENOUGH_WEEKS = 4`
- `weekStarts(now: Date): Date[]` — 8 Mondays 00:00 local, newest first.
- `noteRounds(text: string): number | null` — `null` when the text is not an end note.
- `deliveries(pulls: object[], repo: string): { issue: number, at: Date }[]`
- `returnedRules(pulls: object[]): { at: Date, count: number }[]` — merged PRs whose body matches `/<!-- factory-rules-returned n=(\d+) -->/`.
- `bugsOpened(issues: object[]): Date[]` — `created_at` of the issues that count (labels arrive as `{ name }` objects or strings).
- `qualityRows(projects: { deliveries: { issue, at, rounds: number|null }[], bugs: Date[], rules: { at, count }[] }[], now: Date): { rows: { start: Date, rounds: number|null, bugs: number|null, rules: number|null }[], delivered: boolean, enough: boolean }` — `delivered`: any delivery in the window; `enough`: at least `ENOUGH_WEEKS` rows with a rounds value.
- `fmtRounds(n: number): string`

- [ ] **Step 1: failing tests.** Build every date with local constructors (`new Date(2026, 11, 9, 12)`), `now = new Date(2026, 11, 9, 12)` (a Wednesday; current week starts Monday 7 Dec). Tests and assertions:
  - `weekStarts`: length 8; first is `new Date(2026, 11, 7)`; each has `getDay() === 1` and `getHours() === 0`; all distinct. Same assertions with `process.env.TZ = 'Europe/Paris'` set at the top of the file and `now = new Date(2026, 10, 4, 12)` (window crosses 25 Oct) — Review Focus 5.
  - `noteRounds('# Note de fin de demande #708\n\n- Relecture : 3 tours. Corrigé à sa demande : x') === 3`; `'… - Relecture : 1 tour.'` → 1; `'# Note de fin de demande #9\n\n- Rien à signaler.'` → 1; `'# Autre chose\n- Relecture : 4 tours'` → `null`; `''` → `null` — Review Focus 2.
  - `deliveries`: with `repo = 'o/r'`, pulls `{ merged_at, head: { ref, repo: { full_name } } }`: `claude/issue-12-export` merged → kept; a second PR `claude/issue-12-fix` merged later → still one entry for 12 at the earlier date (Review Focus 1); `merged_at: null` → out; `head.repo.full_name: 'x/r'` → out (Review Focus 4); refs `claude/issue-5-hunt`, `-review`, `-ui`, `-stack`, `-foundation`, `-adoption`, `-revision`, `claude/docs-7`, `feature/x` → out; `claude/issue-6-ui-bouton` → kept (only the exact suffix is excluded).
  - `returnedRules`: body `'…\n<!-- factory-rules-returned n=2 -->'` merged → `[{ at, count: 2 }]`; `n=0` → count 0; no marker, `body: null`, or unmerged → nothing.
  - `bugsOpened`: `OWNER` with `factory:bug` → kept; `NONE` / `CONTRIBUTOR` → out; an item with `pull_request` → out; label `factory:duplicate` → out; body starting `<!-- factory-agent -->` without `factory:kept` → out, with `factory:kept` → kept.
  - `qualityRows`, one project: deliveries this week with rounds 1 and 2, one with `null` → row 0 `rounds === 1.5`; a week with no delivery and no bug → `{ rounds: null, bugs: null, rules: null }`; a week with one delivery, no bug → `bugs === 0`; a week with no delivery and one bug → `bugs === 1`; a week with a `{ count: 0 }` rule entry → `rules === 0`, a week without → `rules === null`; anything dated before the window or after `now`'s week is ignored; `delivered === false` and all rows empty for `[]`; `delivered === true` when the only delivery has `rounds: null`; `enough` false with 3 weeks of rounds, true with 4.
  - `qualityRows`, two projects: rounds [1] and [2, 3] in the same week → `2` (mean of the three, not 1.75); bugs and rules add up.
  - `fmtRounds(1.5) === '1,5'`, `fmtRounds(2) === '2'`, `fmtRounds(4 / 3) === '1,3'`.
- [ ] **Step 2:** `node --test test/panel-quality.test.mjs` → FAIL (module not found).
- [ ] **Step 3:** implement `panel/quality.mjs` (pure, no DOM, no import of `common.mjs`, so Node loads it). Header comment: issue #711 and where each figure comes from.
- [ ] **Step 4:** `node --test test/panel-quality.test.mjs` → PASS.
- [ ] **Step 5:** commit `feat: weekly quality figures from end notes, bugs and hunts (#711)`.

### Task 2: the hunt writes how many rules came back

**Files:**
- Modify: `agent/stages/audit.md` (point 9 « Résumé « Erreurs répétées » »)
- Test: `test/error-hunt.test.mjs`

- [ ] **Step 1: failing test** in `test/error-hunt.test.mjs`, `the hunt summary ends with the count of rules whose error came back (issue #711)`: point 9 of `agent/stages/audit.md` contains the literal `` `<!-- factory-rules-returned n=<N> -->` `` (a marker is machine syntax, not message wording: asserting it literally is allowed); and the panel reads what the instruction writes: `import { returnedRules } from '../panel/quality.mjs'`, take that literal from the file, replace `<N>` by `3`, and assert a merged PR with this body gives `count === 3`.
- [ ] **Step 2:** `node --test test/error-hunt.test.mjs` → FAIL.
- [ ] **Step 3:** add to point 9, before « Rien trouvé : », one sentence (French, « tu »): the summary ends with the invisible line `<!-- factory-rules-returned n=<N> -->`, `<N>` being the number of rules already in the « Pièges connus » whose error came back in this hunt (0 when none); the « Qualité » block of the « Consommation » page reads it. Also in the « Rien trouvé » case when a PR is opened anyway (cleanup only). Do not touch `agent/stages/hunt.md` (its step 6 already points to point 9).
- [ ] **Step 4:** `node --test test/error-hunt.test.mjs test/stack-neutral.test.mjs test/vouvoiement.test.mjs` → PASS.
- [ ] **Step 5:** commit `feat: the hunt summary records how many known rules came back (#711)`.

### Task 3: the block on the page

**Files:**
- Create: `panel/screen-quality.mjs`
- Modify: `panel/screen-usage.mjs` (`openUsage`: start the load; `render`: append the block after `plan(now)`; `onReset`/`closeUsage`: nothing else), `panel/style.css` (next to the `.usage-*` rules), `e2e/fixture.mjs`, `a11y/panel.a11y.mjs` (only if its fake GitHub needs the three new reads to answer for the « Consommation » scan to reach the loaded block), `DESIGN.md`
- Test: `e2e/quality.e2e.mjs` (new; add nothing to `e2e/smoke-routes.txt`: no new route)

**Interfaces:**
- Consumes: everything Task 1 produces; `api`, `cachedGet`, `mapLimit` (`panel/github.mjs`); `$`, `app`, `el`, `store`, `onReset` (`panel/common.mjs`); `fromBase64` (`panel/lib.mjs`). Import specifiers exactly as the other panel modules write them (`test/panel-imports.test.mjs`).
- Produces: `loadQuality(repos: { full_name, name }[]): Promise<void>` (resets the state to « loading », reads, then replaces `#quality` in place if it is still on the page; guarded by a sequence number and `app.token` like `openUsage`), and `qualityBlock(): HTMLElement` (the `fieldset#quality` drawn from the module's state: loading, empty, or table). `screen-usage.mjs` calls `loadQuality(repos)` without awaiting it, right after it computed `repos`, and `qualityBlock()` last in `render()`.

- [ ] **Step 1: fixture.** `withPanel` gets `quality = {}`: full name → `{ pulls: [], bugs: [], notes: { '<n>': text }, fail: false }`, documented in the header comment like `usage`. For a `GET` on a repository present in `quality`, answered right after the `usageFile` handler (before the factory's own `contents` handler and the `o/r` ones): `fail` → 500 on the three reads; `/pulls` with `state=closed` and no `base` → `pulls`; `/issues` with `labels=factory:bug` → `bugs`; `/contents/docs/notes` → `[{ name: '<n>.md', path, type: 'file', sha: 'q<n>-<text length>' }]`; `/contents/docs/notes/<n>.md` → the base64 content with that `sha`, 404 when absent. Repositories absent from `quality` behave as today.
- [ ] **Step 2: failing journeys** in `e2e/quality.e2e.mjs` (helpers `openUsage` copied from `e2e/usage.e2e.mjs`; dates relative to `Date.now()`: « this week » = now, « last week » = now − 7 days, so no test depends on the day it runs; wait with `page.locator('#quality:not([aria-busy])').waitFor()`). Data: `repos: ['o/r', 'o/s']`; `o/r`: PR `claude/issue-12-export` merged now with note 12 « 3 tours », PR `claude/issue-13-fix` merged now with note 13 « 1 tour », one `OWNER` bug created now, one `NONE` bug created now, a merged PR `claude/issue-20-hunt` whose body ends with the marker `n=2`; `o/s`: PR `claude/issue-4-x` merged now, note 4 « 1 tour », no bug. Tests (French names, the criterion's words):
  - `la page Consommation montre un bloc Qualité avec les trois chiffres, par semaine` — `getByRole('group', { name: 'Qualité' })` (or the `h2` « Qualité ») is visible and comes after « Mon forfait » in the DOM; `#quality tbody tr` count is 8; first row cells 1..3 read `1,7` (mean of 3, 1, 1), `1`, `2`; the second row's three cells are empty strings (« une semaine sans demande livrée s'affiche vide, pas à zéro ») and hold no `0`.
  - `changer de projet change les chiffres du bloc, et le reste de la page ne bouge pas` — with `usage: USAGE`-like data, take `innerText` of `.usage-table` (the consumption table) and of `.usage-plan:not(.usage-quality)`; select `o/s` in `#quality-project`; first row becomes `1`, `0`, empty; both texts are unchanged; `document.activeElement.id === 'quality-project'`.
  - `un bug ouvert par une personne extérieure au projet ne compte pas` — covered by the `1` above; assert it in its own test with only the `NONE` bug → bugs cell `0`.
  - `un projet sans demande livrée récente affiche un message clair au lieu d'un bloc vide` — `o/s` with only a PR merged 70 days ago: after selecting it, `#quality table` count is 0, `#quality .usage-empty` is visible with non-empty text, the picker is still there.
  - `le bloc dit que les demandes livrées avant les notes ne sont pas comptées tant qu'il n'a pas assez de semaines` — `#quality .usage-note` visible with the data above; with noted deliveries in 4 different weeks it is absent.
  - `aucun nouvel onglet n'est apparu` — `getByRole('tab')` names on the project screen equal `['Suivi', 'Agent', 'Paramètres']` (read the current list from `panel/index.html` and assert that exact list).
  - `sur téléphone le bloc Qualité se lit sans faire déborder la page` — viewport `{ width: 360, height: 780 }` (open through « Plus » as the phone test of `usage.e2e.mjs`): `document.documentElement.scrollWidth <= innerWidth`, the table's right edge ≤ `innerWidth`, the picker's right edge ≤ `innerWidth`.
  - `un projet illisible n'empêche pas les autres` (Review Focus 3) — `o/s: { fail: true }`: the `o/r` figures show and `#quality .warn` is visible; no `null`/`undefined`/`NaN` in `#usage-view` text.
  - `une note déjà lue n'est pas relue` — `reads` holds `/repos/o/r/contents/docs/notes/12.md` once after opening the page, going back, and opening it again.
- [ ] **Step 3:** `node --test e2e/quality.e2e.mjs` → FAIL (no `#quality`).
- [ ] **Step 4: implement `panel/screen-quality.mjs`** per « Decisions taken here » (reads, cache by `sha`, picker, three states). `aria-busy="true"` on `#quality` while loading; the table has `aria-label` « Qualité par semaine », `th scope="col"` headers and the week as `th scope="row"`; empty cells are empty `td`. A note whose content cannot be read or is not a note stores `null` for its `sha` (Review Focus 2). `onReset` clears the state and the selection.
- [ ] **Step 5: wire `panel/screen-usage.mjs`** (two calls, see Interfaces) and add the CSS: `.usage-quality` 24 px above; `.quality-table` headers `white-space: normal` on a phone too, first column without the 10.5em minimum nor the sticky shadow, no outer frame. Tokens and sizes of `DESIGN.md` only (surface, line, muted, 13 px small text, mono figures).
- [ ] **Step 6:** `node --test e2e/quality.e2e.mjs e2e/usage.e2e.mjs && npm run test:a11y` → PASS (give `a11y/panel.a11y.mjs` the three reads for `proprio/exemple` if the « Consommation » scan must see the table: one delivery with a note, so axe checks the real table).
- [ ] **Step 7: `DESIGN.md`**, « Consommation (page à part) »: in « Disposition générale », after « Mon forfait », the framed block « Qualité » (title on the frame, level 2), its « Projet » list, the 8-week table newest first with its four columns, empty cells, the grey 13 px line while fewer than 4 weeks are counted, the dashed one-sentence frame when nothing was delivered; in « Libellés et explications », that grey line as the block's only sentence; in « Sur téléphone », the four columns fit without sideways scroll, headers on two lines. `node --test test/design-layouts.test.mjs test/design-rule.test.mjs` → PASS.
- [ ] **Step 8:** full local checks (Global Constraints), then commit `feat: « Qualité » block on the « Consommation » page (#711)`.
