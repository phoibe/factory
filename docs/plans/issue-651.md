# Jauges du haut : les pourcentages du forfait relevés chez Claude (#651) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (medium request: one `code` agent runs the whole plan in one go, TDD: failing test first, every task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** two compact gauges, « Tous moteurs » and « Fable », in the top bar right of the « Factory » logo, showing the real weekly plan percentages and resets that a small GitHub workflow reads from Claude's response headers, at most once per 10 min and only while a dashboard is open.

**Architecture:** a new `workflow_dispatch`-only workflow (`gauges.yml`) runs `scripts/gauges.mjs`: it re-checks the stored reading's age, sends one `max_tokens: 1` Messages API request with the owner's subscription key (`CLAUDE_CODE_OAUTH_TOKEN`), reads the `anthropic-ratelimit-unified-7d*` headers and writes `gauges.json` on the `factory-runners` branch (the same branch as `settings.json`, where the manual readings live). The panel reads that file with `readRunnersFile`, draws the gauges from a pure module (`panel/gauges.mjs`) and dispatches the workflow when the reading is older than 10 min. Nothing in `settings.json`, the « Mon forfait » block or the calibration changes.

**Tech Stack:** plain JavaScript (Node 22 `fetch` + browser modules), no dependency, `node --test`, Playwright e2e, axe-core a11y, GitHub Actions.

**Spec:** issue #651, last `<!-- factory-spec -->` comment (`node .factory/scripts/thread.mjs 651`); decisions `docs/adr/0036-…`, `docs/adr/0037-…`; glossary « Jauges du haut », « Relevé automatique », « Remise à zéro », « Clé d'abonnement Claude » (already written). Previous delivery on this page: #628 (`panel/quota.mjs`, `panel/screen-usage.mjs`, `e2e/usage.e2e.mjs`).

## Decisions taken here (pilot facts + this plan)

- **Separate file, not `quota.live`.** `writeQuota` in `panel/screen-usage.mjs` rebuilds `quota` through `quotaFrom`, which keeps only `reset`, `readings`, `calibration`: a `quota.live` key would be wiped by every manual reading, and a write every 10 min to `settings.json` would make the panel's saves fail on a stale sha. So the automatic reading lives in its own file **`gauges.json` on the `factory-runners` branch** (same place as the manual readings for the owner; zero interaction with them by construction). Only the workflow writes it.
- **The reading uses Fable, not the lightest engine.** Live check (08:45 UTC): the `7d_oi` (Fable) headers come only on a request made with `claude-fable-5-2`; a haiku request lacks them. One request with Fable carries both gauges; a rejected 429 still carries the headers and consumes nothing. ADR 0037 gets one sentence about it (Task 5).
- **Throttle on both sides.** The panel dispatches when `at` is ≥ 10 min old and it has not dispatched itself in the last 10 min; the script exits without calling Claude when `at` is < 10 min old. The `concurrency` group keeps at most one run + one pending. Several screens therefore never cause more than one Claude call per 10 min. No `askedAt` stamp in the file (the panel never writes it).
- **Where the gauges show:** with the project screen (`project-view`, which holds Suivi, Agent, Paramètres, Réglages généraux, Consommation); hidden on the login screen and on « Aucun projet pour l'instant » (the Consommation page they open lives in the project screen).

## Data shape — `gauges.json` on `factory-runners`

```json
{
  "v": 1,
  "at": "2026-11-30T08:45:03.000Z",
  "error": null,
  "all":   { "used": 0.91, "reset": "2026-12-07T08:00:00.000Z", "at": "2026-11-30T08:45:03.000Z" },
  "fable": { "used": 1.0,  "reset": "2026-12-03T17:00:00.000Z", "at": "2026-11-30T08:45:03.000Z" }
}
```

- `at`: start of the last attempt, success or not (the throttle). `error`: outcome of that attempt, `null` | `"refused"` (401/403, or no key) | `"missing"` (headers absent, other HTTP error, network failure).
- `all` / `fable`: `null` until first given. `used` = the header's utilization as given (0.91 → 91 %, may exceed 1). `reset` = header unix seconds → ISO. Each gauge's own `at` = last attempt that gave it; a gauge not given keeps its previous value and `at`.
- A gauge is **stale** when `error !== null && gauge.at !== at` (refused: both; Fable headers missing: Fable only).

## Global Constraints

- No dependency; Node 22 global `fetch`; browser modules only (no build).
- Request: `POST https://api.anthropic.com/v1/messages`, headers `authorization: Bearer <CLAUDE_CODE_OAUTH_TOKEN>`, `anthropic-version: 2023-06-01`, `anthropic-beta: oauth-2025-04-20`, `content-type: application/json`; body `{ model: 'claude-fable-5-2', max_tokens: 1, system: "You are Claude Code, Anthropic's official CLI for Claude.", messages: [{ role: 'user', content: 'ok' }] }`; 30 s timeout. Headers read: `anthropic-ratelimit-unified-7d-utilization`, `-7d-reset`, `anthropic-ratelimit-unified-7d_oi-utilization`, `-7d_oi-reset`. HTTP 200 and 429 (and any status except 401/403) are accepted when the headers are there. The key is never logged.
- Workflow: `workflow_dispatch` only, **no `schedule`**; `concurrency: { group: plan-gauges, cancel-in-progress: false }`; `permissions: contents: write`; `timeout-minutes: 3`; dispatched by the panel with `{ ref: 'main' }` like `runners.yml` in `panel/screen-general.mjs`.
- Panel timing: `READ_EVERY = 10 min`, `AGE_SHOWN = 15 min`; read on login/load, on a 60 s tick (re-read only when waiting for a dispatched reading or when the last read is ≥ 10 min old), and when the tab becomes visible; nothing at all while `document.hidden`.
- Exact copy (French, through the page's usual spaces): names « Tous moteurs », « Fable »; « relevé en cours… »; « indisponible » (no number ever given and the last attempt failed); percent `43 %` (rounded, no « ≈ »); reset short `lun. 9 h` (`9 h 30` when minutes ≠ 0, browser local time), long `lundi à 9 h`; age `il y a 20 min` / `il y a 2 h` / `il y a 3 j` (`à l'instant` under 1 min); aria label `Tous moteurs : 43 %, remise à zéro lundi à 9 h` (+ `, relevé il y a 2 h` when the age shows; `Tous moteurs : 0 %, remise à zéro passée` after the reset; `Tous moteurs : relevé en cours…`).
- Status sentences (Consommation, under the title), exact:
  - refused: « Les jauges du haut ne se mettent plus à jour : Claude a refusé la clé d'abonnement de la factory (dernier relevé il y a 3 h). Renouvelez-la : la marche à suivre est dans la page de présentation de la factory. »
  - missing: « Les jauges du haut ne se mettent plus à jour : Claude n'a pas donné les pourcentages au dernier relevé (il y a 3 h). Rien à faire de votre côté : la factory réessaie toute seule. »
  - The parenthesis uses the age of the oldest stale gauge and is left out when no gauge was ever given.
- Colors only from DESIGN.md tokens: track `--track`; fill `--muted` (normal, < 80), `--warn-line` (≥ 80), `--danger` (≥ 100, bar full, real number shown); stale: fill and text `--muted` whatever the number. Numbers in mono (Mono Numbers Rule), units in the text font. Touch target ≥ 44 px. Bars fully rounded (999 px).
- The Consommation page, « Mon forfait », manual readings and calibration are untouched (only the status line is added); the right-hand top buttons do not move.
- e2e: one new file `e2e/quota-gauges.e2e.mjs`, one test per browser-verifiable criterion, named in French with the spec's words.
- Commit with `git add <files> .factory/journal` (never `git add -A`). Commands: `npm test`; e2e `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/<file>` and `… npm run test:e2e`; `… npm run test:a11y`; `npm run lint`, `npm run typecheck`, `npm run build` before the PR. Never touch `.factory/`.

## Review Focus

1. **Clock skew between the browser and GitHub**: a browser clock ahead makes every reading look old; the tab must still dispatch at most once per 10 min (its own `askedAt`), and the script throttles on its own clock. → `needsReading` test in Task 1.
2. **`gauges.json` unreadable** (truncated, hand-edited, invalid JSON): the panel shows « relevé en cours… » and asks; the script treats it as no previous reading and overwrites it. → `parseGauges` test (Task 1) and `takeReading` test (Task 2).
3. **Hidden tab / phone in the pocket**: no dispatch while `document.hidden`, even past 10 min; one on coming back. → e2e test in Task 3.
4. **Stale and past reset together**: shows `0 %`, grey, with its age, no reset date. → `gaugeView` test in Task 1.
5. **Narrow phone (360 px)** with ages shown on both gauges: no horizontal overflow, logo and both gauges on the first row. → e2e test in Task 3.

---

### Task 1: Pure gauge logic (`panel/gauges.mjs`)

**Files:**
- Create: `panel/gauges.mjs`
- Test: `test/panel-gauges.test.mjs`

**Interfaces:**
- Produces:
  - `GAUGES_FILE = 'gauges.json'`, `READ_EVERY = 600_000`, `AGE_SHOWN = 900_000`, `GAUGE_NAMES = { all: 'Tous moteurs', fable: 'Fable' }`
  - `parseGauges(raw: unknown) → Live | null` — `null` unless `raw.at` is a valid ISO date; a gauge without finite `used >= 0`, valid `reset` and `at` becomes `null`; an `error` outside the three values becomes `'missing'`.
  - `needsReading(live: Live|null, now: number, askedAt: number|null) → boolean` — `(!live || now - Date.parse(live.at) >= READ_EVERY) && (askedAt == null || now - askedAt >= READ_EVERY)`.
  - `ageText(ms: number) → string`, `resetText(iso: string, long = false) → string`.
  - `gaugeView(key: 'all'|'fable', live: Live|null, now: Date) → { state: 'pending'|'unavailable'|'fresh'|'reset', stale: boolean, level: 'empty'|'normal'|'high'|'full'|'stale', percent: number|null, fill: number, text: string, reset: string, age: string, label: string }` — `text` is `'43 %'`, `'relevé en cours…'` or `'indisponible'`; `fill = min(percent, 100) / 100`; `age` non-empty when the gauge's age > `AGE_SHOWN` or it is stale; `reset` empty after the reset.
  - `statusSentence(live: Live|null, now: Date) → { text: string, tone: 'warn'|'muted' } | null` — `warn` for refused, `muted` for missing, `null` without error.

- [ ] **Step 1: Write the failing tests** (build dates with the local constructor, e.g. `new Date(2026, 11, 7, 9, 0)` = lundi, so they hold in any time zone)
  - `gaugeView` fresh 0.43, reset lundi 9 h, read 2 min ago → `{ state: 'fresh', level: 'normal', percent: 43, text: '43 %', reset: 'lun. 9 h', age: '', label: 'Tous moteurs : 43 %, remise à zéro lundi à 9 h' }`.
  - 0.85 → `level 'high'`; 0.80 → `'high'`; 0.79 → `'normal'`; 1.04 → `{ level: 'full', percent: 104, fill: 1, text: '104 %' }`; 0.425 → 43.
  - no file → both `{ state: 'pending', level: 'empty', fill: 0, text: 'relevé en cours…', label: 'Tous moteurs : relevé en cours…' }`; `fable: null` with `error: 'missing'` → `{ state: 'unavailable', text: 'indisponible' }`.
  - read 20 min ago → `age: 'il y a 20 min'`, label ends `, relevé il y a 20 min`; 14 min → `age: ''`.
  - `error: 'refused'`, gauges read 3 h before `at`, 0.95 → `{ stale: true, level: 'stale', percent: 95, age: 'il y a 3 h' }`; `error: 'missing'` with `all.at === at` and older `fable.at` → only Fable stale.
  - reset 1 min in the past → `{ state: 'reset', percent: 0, text: '0 %', reset: '', label: 'Tous moteurs : 0 %, remise à zéro passée' }`; same while stale → `level 'stale'`, `percent 0`, age shown (Review Focus 4).
  - `resetText` minutes ≠ 0 → `'jeu. 18 h 30'` / `'jeudi à 18 h 30'`; `ageText(30_000) === 'à l\'instant'`, `ageText(3 * 864e5) === 'il y a 3 j'`.
  - `needsReading(null, now, null) === true`; at 9 min → false; at 10 min → true; at 2 h but `askedAt` 3 min ago → false (Review Focus 1).
  - `parseGauges('{ not json')`, `parseGauges({})`, `parseGauges({ at: 'x' })` → `null`; a gauge with `used: 'a'` → that gauge `null`, the other kept (Review Focus 2).
  - `statusSentence` refused / missing → the two exact sentences of Global Constraints with `il y a 3 h`; no gauge ever given → sentence without the parenthesis; `error: null` → `null`.
- [ ] **Step 2:** `node --test test/panel-gauges.test.mjs` → FAIL (module not found).
- [ ] **Step 3:** implement `panel/gauges.mjs` (no DOM; `Intl`/`toLocaleDateString('fr-FR', { weekday })` for the day names).
- [ ] **Step 4:** `node --test test/panel-gauges.test.mjs` → PASS; `npm test` → PASS.
- [ ] **Step 5:** commit `feat(panel): pure logic of the top plan gauges (#651)`.

### Task 2: The automatic reading (script + workflow)

**Files:**
- Create: `scripts/lib/gauges.mjs`, `scripts/gauges.mjs`, `.github/workflows/gauges.yml`
- Test: `test/gauges-reading.test.mjs`, `test/gauges-workflow.test.mjs`

**Interfaces:**
- Consumes: `GAUGES_FILE`, `READ_EVERY`, `parseGauges` from `panel/gauges.mjs` (import `../../panel/gauges.mjs`, as `scripts/lib/runners.mjs` does); `branchStore(gh)` from `scripts/runners.mjs` and `github()` from `scripts/lib/github.mjs` (same store as `status.json`).
- Produces:
  - `scripts/lib/gauges.mjs`: `MODEL = 'claude-fable-5-2'`, `API_URL`, `requestInit(token: string) → RequestInit` (Global Constraints), `readingFrom({ status: number, headers: { get(name): string|null } }) → { all: {used, reset}|null, fable: {used, reset}|null, error: null|'refused'|'missing' }` (401/403 → refused with both null; otherwise gauges from headers, `error = all && fable ? null : 'missing'`), `merged(prev: Live|null, reading, now: Date) → Live` (Data shape rules).
  - `scripts/gauges.mjs`: `takeReading({ token: string, store: { read(path), write(path, value) }, fetchImpl = fetch, now = () => new Date() }) → Promise<{ skipped: true } | { live: Live }>`; run as main with `GITHUB_TOKEN`, `GITHUB_REPOSITORY`, `CLAUDE_CODE_OAUTH_TOKEN`; logs one line (`status 429; gauges: all, fable` or `skipped: fresh`), never the key nor the body.

- [ ] **Step 1: Write the failing tests** (`test/gauges-reading.test.mjs`, fixture headers as a `Headers` object)
  - 200 with `7d-utilization: 0.91`, `7d-reset: 1765094400`, `7d_oi-utilization: 1.0`, `7d_oi-reset: 1764781200` → `{ all: { used: 0.91, reset: new Date(1765094400e3).toISOString() }, fable: { used: 1, reset: … }, error: null }`.
  - 429 with the same headers → same reading (a refused Fable week is a good reading).
  - 200 without the `7d_oi` headers → `fable: null, error: 'missing'`; 500 without headers → both null, `'missing'`; `utilization: 'abc'` → that gauge null.
  - 401 and 403 → `{ all: null, fable: null, error: 'refused' }`.
  - `merged`: Fable not given keeps the previous `fable` with its old `at`; new `all.at === live.at === now`.
  - `takeReading` with a stored `at` 5 min old → `{ skipped: true }`, `fetchImpl` and `store.write` never called.
  - `takeReading` sends `API_URL`, `authorization: Bearer k`, `anthropic-beta: oauth-2025-04-20`, `anthropic-version: 2023-06-01`, body `model: 'claude-fable-5-2'`, `max_tokens: 1`, and writes `GAUGES_FILE`.
  - empty token → writes `error: 'refused'`, never calls `fetchImpl`; `fetchImpl` rejecting → `error: 'missing'`, previous numbers kept.
  - stored file unreadable (`store.read` → `null` or garbage) → reads and writes normally (Review Focus 2).
  - `test/gauges-workflow.test.mjs` reads `.github/workflows/gauges.yml`: has `workflow_dispatch:`, no `schedule:`, `group: plan-gauges`, `cancel-in-progress: false`, `contents: write`, `CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}`, `run: node scripts/gauges.mjs`.
- [ ] **Step 2:** `node --test test/gauges-reading.test.mjs test/gauges-workflow.test.mjs` → FAIL.
- [ ] **Step 3:** implement the two scripts and the workflow (`actions/checkout@v4`, `actions/setup-node@v4` Node 22, `ubuntu-24.04`, `timeout-minutes: 3`, `GITHUB_TOKEN: ${{ github.token }}`); header comment explaining why Fable and why no schedule.
- [ ] **Step 4:** the tests → PASS; `npm test` → PASS.
- [ ] **Step 5:** commit `feat(factory): read the plan gauges from Claude's response headers (#651)`.

### Task 3: The gauges in the top bar

**Files:**
- Create: `panel/screen-gauges.mjs`, `e2e/quota-gauges.e2e.mjs`
- Modify: `panel/index.html` (`<div id="gauges" class="gauges" hidden></div>` right after `.brand` in `header.top`), `panel/style.css`, `panel/app.mjs` (import the module; call `refreshGauges()` next to each `refreshRuns()`), `e2e/fixture.mjs` (POSTs to `/repos/phoibe/factory/actions/workflows/gauges.yml/dispatches` go to a new `gaugeAsks` array passed to the journey, **not** to `writes`, so existing tests that check `writes` stay valid)

**Interfaces:**
- Consumes: Task 1 (`parseGauges`, `needsReading`, `gaugeView`, `GAUGES_FILE`, `READ_EVERY`); `readRunnersFile(api, path)` (`panel/machine.mjs`); `api`; `onReset`, `onView`, `provide`, `call` (`panel/common.mjs`); `call('openGeneral', from)` then `call('openUsage')`.
- Produces: `export async function refreshGauges()` (also `provide('refreshGauges')`); module state `live`, `askedAt`, `waiting`; `drawGauges()` also fills `#usage-gauges-status` (Task 4).
- Behaviour: one `<button type="button" class="gauge" data-level="…" aria-label="…">` per gauge (name, bar, number, `· reset`, grey age); click → open « Consommation » with the gauge as focus-return target. `#gauges` hidden unless the screen is `project-view`; `onReset` clears timers, state and hides it. Dispatch: `api('/repos/phoibe/factory/actions/workflows/gauges.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) })`, failure ignored; `waiting` until `live.at` > `askedAt` or 5 min passed.
- Layout: desktop one line per gauge (bar 48 × 4 px), `margin-right: auto` on `#gauges` so the nav stays right; phone (≤ 600 px) logo and gauges on the first row, each gauge on two lines (name + number / bar + age, or reset when no age), 12–13 px text.

- [ ] **Step 1: Write the failing e2e tests** in `e2e/quota-gauges.e2e.mjs` (`factoryFiles['gauges.json']`, mutated in place to make fresh numbers arrive, `page.clock.install()` + `runFor` for timers, `setHidden` as in `e2e/dots-refresh.e2e.mjs`; expected reset labels computed in Node with the local `Date` constructor):
  - `à droite du logo Factory, Tous moteurs puis Fable avec leur barre, leur pourcentage et leur remise à zéro` — `43 %`, `lun. 9 h`, `12 %`; gauges' left > logo's right, Tous moteurs before Fable; « Se déconnecter » right edge = viewport − 16 px.
  - `si le dernier relevé a moins de 10 minutes, rien n'est redemandé à Claude` — `gaugeAsks` stays empty after load.
  - `sinon le relevé précédent s'affiche avec son âge en gris, puis les chiffres frais arrivent et l'âge disparaît` — 20 min old: « il y a 20 min » visible, one ask `{ ref: 'main' }`; file updated + 60 s → new number, no age.
  - `la toute première fois, les deux jauges sont vides et disent relevé en cours…` — no file: two « relevé en cours… », one ask.
  - `toutes les 10 minutes et au retour sur l'onglet, les chiffres sont redemandés si le dernier relevé a plus de 10 minutes` — 1-min-old file: no ask; +10 min → one ask; hidden past 10 more min → no ask (Review Focus 3); visible → one ask.
  - `sur téléphone, les deux jauges tiennent dans la barre du haut à côté du logo` — 390 × 844 and 360 × 780 with both ages shown (Review Focus 5): same row as the logo, `scrollWidth <= clientWidth`, « Nouvelle fonctionnalité » and « Plus » still visible.
  - `un toucher sur une jauge ouvre la page Consommation` — heading « Consommation » level 1; « ← Retour aux réglages généraux » leads to « Réglages généraux ».
  - `les jauges restent sur les Réglages généraux, la page Consommation et l'onglet Agent en plein écran, jamais sur la page de connexion`.
  - `une jauge à 85 % est orange, à 104 % rouge et pleine avec le chiffre réel, une jauge périmée grise avec son âge` — `data-level` `high` / `full` (+ fill width = track width, text `104 %`) / `stale`.
  - `après la remise à zéro annoncée, la jauge affiche 0 %`.
  - `pour un lecteur d'écran, chaque jauge se lit en entier` — accessible name `Tous moteurs : 43 %, remise à zéro lundi à 9 h`.
  - `deux écrans ouverts montrent les mêmes chiffres` — two pages of one context on the same file show the same texts.
- [ ] **Step 2:** `CHROMIUM_PATH=/opt/pw-browsers/chromium timeout 300 node --test e2e/quota-gauges.e2e.mjs` → FAIL.
- [ ] **Step 3:** implement (HTML, CSS with tokens only, `panel/screen-gauges.mjs`, `app.mjs`, fixture).
- [ ] **Step 4:** the file → PASS; then `… npm run test:e2e` and `… npm run test:a11y` → PASS (fix any existing test the new reads/asks disturb through the fixture, never by weakening it).
- [ ] **Step 5:** commit `feat(panel): top plan gauges next to the logo (#651)`.

### Task 4: The status sentence on « Consommation »

**Files:**
- Modify: `panel/index.html` (`<p id="usage-gauges-status" class="machine-status" hidden></p>` between `#usage-title` and `#usage`), `panel/screen-gauges.mjs` (`drawGauges` sets its text and `warn` / `muted` class from `statusSentence`, hidden when `null`)
- Test: `e2e/quota-gauges.e2e.mjs`

**Interfaces:**
- Consumes: `statusSentence` (Task 1), `drawGauges` (Task 3).

- [ ] **Step 1: Write the failing e2e tests**
  - `quand Claude a refusé la clé, la page Consommation le dit en une phrase sous son titre` — `error: 'refused'`, gauges 3 h old: the exact refused sentence, right after the heading; the rest of the page unchanged (« Mon forfait » present).
  - `quand Claude n'a pas donné les pourcentages, la page dit que la factory réessaie toute seule` — the exact missing sentence.
  - `quand les jauges se mettent à jour, aucune phrase sous le titre` — `error: null`: `#usage-gauges-status` hidden.
- [ ] **Step 2:** run the file → the 3 new tests FAIL.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** the file → PASS; `npm test` → PASS.
- [ ] **Step 5:** commit `feat(panel): say on Consommation why the gauges stopped (#651)`.

### Task 5: Documents

**Files:**
- Modify: `DESIGN.md`, `STACK.md`, `README.md`, `docs/adr/0037-la-factory-releve-elle-meme-les-jauges-du-forfait-avec-la-cle-d-abonnement.md`

- [ ] **Step 1:** `DESIGN.md` — section 7, a **Jauges du haut** (#651) component: content, sizes, the four colors and grey stale state, age, « relevé en cours… », 0 % after reset, aria label, phone two-line form; « Mises en page › Projet » top bar: « logo « Factory », puis les deux jauges du haut, boutons discrets à droite » and the phone first row; « Consommation »: the status sentence under the title.
- [ ] **Step 2:** `STACK.md` — « Claude (abonnement) »: also read every 10 min at most, while a dashboard is open, from a GitHub machine, for the top gauges; « Branches dédiées »: + le dernier relevé automatique des jauges. `README.md` step 3: `CLAUDE_CODE_OAUTH_TOKEN` also feeds the top gauges; to renew it, `claude setup-token` then replace the secret. ADR 0037: one sentence — the reading uses Fable, the only engine whose answer carries the Fable gauge; a refused request consumes nothing.
- [ ] **Step 3:** `npm run lint`, `npm run typecheck`, `npm run build`, `npm test` → PASS.
- [ ] **Step 4:** commit `docs: top plan gauges in design, stack and readme (#651)`.
