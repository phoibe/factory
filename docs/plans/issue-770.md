# Estimations recalculées par le tableau (issue #770) — plan

> For agentic workers: one `code` sub-agent executes this plan in one go (skill `executing-plans`). Steps use `- [ ]`.

**Goal:** the board computes the remaining time of every working card itself (history of comparable requests, time
already spent, build phase), with a range whose top is at most twice its bottom, a single figure under 10 min, a real
figure after an overrun, and starting values that match measured durations.

**Architecture:** all the maths stays pure in `panel/eta.mjs` (history → typical duration and spread → remaining time).
The build phase is derived automatically by the agent's journal hook from the sub-agents it launches (no instruction
to follow, unlike the mid-run re-estimate the agent never posted) and written as a hidden note in the factory's
« Dernier lancement » comment, next to `factory-alive`; the board reads it like `aliveFrom`.

**Tech stack:** plain ES modules, `node --test` (run with `npm test` or `node --test test/<file>`), Playwright e2e.

**Spec:** last `<!-- factory-spec -->` comment of issue #770 (Spec version 1), read with `node .factory/scripts/thread.mjs 770`.

## Global constraints

- Starting values (minutes): `DEFAULT_MINUTES = { grilling: 2, spec: 1, building: 25, visual: 9, checks: 5, acceptance: 2, blocked: 5 }`, `BUILD_DEFAULTS = { small: 12, medium: 25, large: 45 }`. Used while a group has fewer than 2 samples.
- History: the last 50 finished stays per comparison group (`HISTORY = 50`), whatever their age.
- Groups: `request` (feature, bug, anything else: compared by stage, and by size in « building ») ; `audit`, `hunt`, `ui-polish`, `stack` each compared only with themselves.
- Range: `high <= 2 * low` always ; remaining `< 10` min → one figure (`low === high`).
- Overrun: « Plus long que prévu · encore environ X » with X ≥ 5 min ; the words « nouvelle estimation en cours » disappear everywhere.
- Phase words shown: `plan`, `écriture`, `relecture`, `captures` → « Étape 3/6 · Construction · relecture ».
- Pièges connus (CLAUDE.md): after-`await` checks with `same()` in the board ; new module memory reset (here: new `live` keys go in `blankBoard()` and `BOARD_KEYS`) ; factory notes only from trusted authors (`trustNotes`, `github-actions[bot]` session comment) ; every GitHub list read on all its pages (loop on `page=${page}`, stop only on an empty page) ; never `data-may-cut` on the time line or the step line: they wrap.
- Never edit `.factory/` (regenerated from `agent/`).

## Review focus

1. Card whose label history is not loaded (no stay, no run): `done` falls back to `now - agent.at`, never NaN/negative.
2. Phase note left from a previous run (older than the open `factory:running` interval) or on a card no longer running/in « building »: not shown, not used.
3. A stranger's comment carrying `<!-- factory-phase … -->` or a forged `<!-- factory-session -->`: ignored (only `github-actions[bot]`, after `trustNotes`).
4. A general review / hunt with no history and no agent estimate: never takes the feature history ; falls back to `BUILD_DEFAULTS.medium`.
5. A card relaunched automatically keeps « Relancée automatiquement… », never « Plus long que prévu » (existing `retriedLine` path untouched; keep test/panel-frozen-card.test.mjs green).

---

### Task 1: Pure estimation model (`panel/eta.mjs`)

**Files:** Modify `panel/eta.mjs` ; Test `test/panel-eta.test.mjs` (rewrite the tests of removed functions).

**Interfaces (produces):**
- `export const HISTORY = 50`
- `export function groupOf(labels: string[]): 'request'|'audit'|'hunt'|'ui-polish'|'stack'` (`factory:audit` → `audit`, etc.)
- `export function finishedCount(events): number` — distinct non-PR issue numbers with a `closed` event.
- `export function history(events, now, { sizes = {}, groups = {} }): Map<string, number[]>` — key `` `${group}:${col}:${size}` `` where `size` is the issue's size only for `col === 'building'` (else `''`); value = agent/machine minutes of each finished stay (`workIn`, unchanged rules), ordered by stay end, newest 50 kept. Replaces `stageMinutes` and `buildingMinutes` (remove both).
- `export function typicalOf(hist, group, col, size = null): { minutes: number, spread: number, samples: number[] }` — samples of the key (for « building » with unknown size: all sizes of that group+col). ≥2 samples → `minutes = median`, else `DEFAULT_MINUTES[col]` (building: `BUILD_DEFAULTS[size ?? 'medium']`). `spread` = `(q3 - q1) / (2 * median)` clamped to `[0.15, 1/3]` with ≥4 samples (nearest-rank quantiles), else `1/3`.
- `export function remaining({ done, typical, spread, samples = [], phase = null, sincePhase = 0 }): { overrun: boolean, next: number, low: number, high: number }` — algorithm:
  1. `limit = typical * (1 + spread)` ; `overrun = done >= limit` ; `R = samples.filter((s) => s > done).map((s) => s - done)`.
  2. Overrun: `next = max(5, round(R.length >= 2 ? median(R) : done / 4))`, `low = high = next`.
  3. Else `mid = R.length >= 2 ? median(R) : typical - done` ; with a phase, `p = typical * PHASE_LEFT[phase] - sincePhase` and `PHASE_LEFT = { plan: 0.9, ecriture: 0.75, relecture: 0.3, captures: 0.15 }`: if `p > 0`, `mid = min(mid, p)` ; `mid = max(1, mid)`.
  4. `mid < 10` → `low = high = next = round(mid)` (at least 1).
  5. Else `w = mid * spread * mid / (mid + done)` ; `low = round(mid - w)`, `high = max(low + 1, round(mid + w))` ; if `high > 2 * low`, `low = ceil(high / 2)` ; `next = round(mid)`.
- `estimate(item, events, hist, now, agent = null, marks = {})` — **third parameter is now `hist`** (from `history`), `marks` gains `phase: { phase, at } | null`. Typical for building: `typicalOf(hist, group, 'building', agent?.size)` ; with an agent estimate and fewer than 2 samples in that group, `typical = group === 'request' ? min((agent.min + agent.max) / 2, default) : (agent.min + agent.max) / 2` ; with ≥2 samples, `min(midpoint, median)` (« rabotée par l'historique »). `done` = work in the current stay over all its runs (checks: from `max(stay.start, marks.turnAt)` when given, the wait for the dev server is not work) ; no stay and no run → `now - agent.at` when an agent estimate exists, else 0. Phase used only when `col === 'building'`, the card is running and `phase.at >=` start of the open running interval ; then returned as `e.phase` (else `null`). « yours » total = sum of `typicalOf(...).minutes` of the later columns (building with the size). Returned shape unchanged otherwise (`overrun`, `next`, `nextLow`, `nextHigh`, `total`…).
- `parseEstimate`: cap `max` at `2 * min` (was 2.5).
- `etaText` overrun: « Plus long que prévu · encore environ X (hors vos réponses) ».

- [ ] **Step 1: failing tests** in `test/panel-eta.test.mjs` (no exact sentence except the spec's labels, no wall clock: fixed `T0`):
  - `defaults match the measured durations`: `DEFAULT_MINUTES.grilling === 2`, `.spec === 1`, `.checks === 5`, `.visual === 9`, `BUILD_DEFAULTS.medium === 25` (criterion 6).
  - `no history: a medium build announces about 25 min` — `estimate` on a running building card at `done = 0` with `agent = null`, size medium via `marks`/agent `{ size:'medium', min:20, max:40 }`: `20 <= next <= 30`; a grilling card: `next <= 3`; a checks card: `4 <= next <= 6`.
  - `the top of a range is never more than twice its bottom` — loop `typical ∈ {2,5,12,25,45,90,200}`, `done ∈ 0..300 step 3`, spreads `{0.15, 1/3}`, samples `[]` and `[10,20,30,40,60]`: `high <= 2 * low` and `low >= 1`; and `parseEstimate` of `min=10 max=50` gives `max === 20` (criterion 3).
  - `under 10 min, one figure`: whenever `next < 10` and not overrun, `low === high` (criterion 4).
  - `the remaining time goes down as work goes on` — no samples, typical 25: `next` at done 0, 5, 10, 15 strictly decreasing (criterion 1).
  - `after an overrun, a real figure of at least 5 min` — done 40, typical 25, no samples → `overrun && next === 10` ; done 300 → `next === 75` ; samples `[50, 60, 70]`, done 45, typical 30 → `next === 15` ; done 34 → `next >= 5` (criterion 2).
  - `relecture brings the estimate down clearly` — typical 25, done 10: `remaining({phase:'relecture', sincePhase:0}).next < remaining({phase:'ecriture', sincePhase:5}).next - 3` (criterion 5).
  - `a review is only compared with reviews` — `history` with two finished `request` builds of 10 min and two `audit` builds of 90 min (groups map): `typicalOf(h,'audit','building').minutes === 90`, `typicalOf(h,'request','building','medium')` unaffected by the audits (criterion 8) ; and an `audit` with no samples and an agent estimate 60–120 → typical 90 (not capped by `BUILD_DEFAULTS`).
  - `history keeps the 50 newest stays` — 10 old stays of 100 min then 50 newer of 20 min → median 20.
  - `a « spec » card waiting for the owner, medium, no history: about 40 min after it` — `status === 'yours'` and `38 <= total <= 44` (criterion 7).
  - `a stale phase is ignored` — phase `at` before the open running interval → `e.phase === null` and same `next` as without phase ; card not running → `e.phase === null`.
  - Keep the existing `labelIntervals`, `situationStart`, `kindParts`, `humanMinutes` tests ; adapt the others to `history`/`hist`.
- [ ] **Step 2:** `node --test test/panel-eta.test.mjs` → FAIL.
- [ ] **Step 3:** implement as specified above.
- [ ] **Step 4:** `node --test test/panel-eta.test.mjs` → PASS.

### Task 2: Card lines (`panel/live.mjs`, `panel/lib.mjs`)

**Interfaces (produces):**
- `timeLine(e)`: overrun → `` `Plus long que prévu · encore environ ${humanMinutes(e.next)}` ``.
- `export const PHASE_WORDS = { plan: 'plan', ecriture: 'écriture', relecture: 'relecture', captures: 'captures' }` and `export function stepName(p, { upcoming = false, phase = null } = {}): string` in `panel/live.mjs` → `Étape 3/6 · Construction · relecture` (` à venir` suffix as today when upcoming; unknown phase ignored).
- `export function phaseFrom(comments): { phase, at } | null` in `panel/lib.mjs`, beside `aliveFrom`: only the `github-actions[bot]` comment carrying `<!-- factory-session -->`, regex `/<!-- factory-phase (plan|ecriture|relecture|captures) (\S+) -->/`, `at` a finite `Date.parse`, else null.

- [ ] **Step 1: failing tests**: `test/panel-live.test.mjs` — replace the « nouvelle estimation en cours » assertion: overrun line matches `/^Plus long que prévu · encore environ \d/` and not `/nouvelle estimation/` ; `stepName({index:2,total:6,name:'Construction'}, {phase:'relecture'}) === 'Étape 3/6 · Construction · relecture'`, without phase `'Étape 3/6 · Construction'`. `test/panel-lib.test.mjs` — `phaseFrom`: reads the bot's session note ; ignores the same text in a comment by `o` or by a stranger, a bot comment without the session marker, an unknown phase word, a bad date.
- [ ] **Step 2:** run both files → FAIL. **Step 3:** implement. **Step 4:** → PASS.

### Task 3: Board wiring (`panel/screen-board.mjs`)

- `live` / `blankBoard()` / `BOARD_KEYS` gain `phases: new Map()` (number → `phaseFrom(thread)`) and `sizes: new Map()` (done request number → size or null).
- In the comments loop: `phaseFrom(thread)` stored like `alive` (set `previewsChanged` on change).
- `doneSizes()` next to `doneReleases()`: for the 50 most recent done requests (not PRs, not releases) missing from `live.sizes`, read every comment page (`for (let page = 1; page <= Math.ceil(d.comments / 100); page++)` with `page=${page}`), `trustNotes`, `parseEstimate(...)?.size ?? null`; `mapLimit(…, 6, …)`; `if (!same()) return` after every `await`.
- `deepEvents()`: pages 2… with `page=${page}` until an empty page, or `finishedCount(live.events) >= HISTORY`, with a ceiling of 30 pages written on the line (`// at most 30 pages: …`). No longer stops on a short page.
- `drawBoard()`: `hist = history(live.events, now, { sizes, groups })` with `sizes` from `live.plans` and `live.sizes`, `groups` from `live.issues` and `live.done` labels via `groupOf`. `card()` passes `hist` and `phase: live.phases.get(c.number) ?? null` to `estimate`, and `stepTrack(c, e.phase)` uses `stepName`.
- CSS: nothing to add unless the e2e below finds a cut; `.eta` and `.step-name` must keep normal wrapping (no `nowrap`, no ellipsis, no `data-may-cut`).

- [ ] **Step 1: failing e2e** `e2e/card-estimate.e2e.mjs` (fixture `withPanel` with `events` and `comments`): a running « building » feature whose building/running labels were put 300 min ago and whose session comment (user `github-actions[bot]`) carries `<!-- factory-phase relecture <iso of 2 min ago> -->` → its `.eta` matches `/Plus long que prévu · encore environ/` and never `/nouvelle estimation/` ; its `.step-name` contains `Construction · relecture`. A second running building card with a stranger's comment carrying the phase note → `.step-name` has no `·` after « Construction ».
- [ ] **Step 2: phone widths** — in `e2e/phone-widths.e2e.mjs` add that same overrun + relecture card to `ISSUES` (with `events` and `comments` in `sweep`'s options) and wait in the « Suivi » screen for its `.eta` with « Plus long que prévu » and its `.step-name` with « relecture » (criterion 9: the sweep already fails on sideways scroll or a cut text from 320 to 390 px).
- [ ] **Step 3:** wire as above ; `npm test` (unit, incl. panel-session, panel-after-await, github-lists) and the two e2e files → PASS.

### Task 4: Agent phase signal (`agent/scripts/journal.mjs`, `agent/scripts/alive.mjs`)

**Interfaces (produces):**
- `journal.mjs` `bashEntries`: a command running `.factory/scripts/shots.mjs capture` adds `{ kind: 'shots' }`.
- `alive.mjs`: `export const PHASE_OF_TASK = { plan: 'plan', build: 'ecriture', bug: 'ecriture', 'task-review': 'ecriture', 'final-review': 'relecture', 'review-round': 'relecture', 'review-fix': 'relecture', 'short-check': 'relecture', 'scope-check': 'relecture', security: 'relecture', 'design-critique': 'relecture' }` ; `export function phaseOf(journalText): { phase, at } | null` — entries after the latest `run` entry whose stage is `build` or `bugfix` ; an `agent` entry with `task` in the map, a `lane: 'fast'` entry (→ `ecriture`), a `shots` entry (→ `captures`) ; the last one wins, `at` = `t` of the entry where the phase last changed. `export function markPhase(body, phase, iso): string` (one note, replaced in place, like `markAlive`).
- `heartbeat`: a beat is also due when `phaseOf(journal)?.phase` differs from the phase stamped in `${stamp}.phase` ; the detached beat passes `phase`/`phaseAt` ; `beat()` writes `markPhase(markAlive(body, iso), phase, phaseAt)` when a phase is known ; `beatAndStamp` writes `${stamp}.phase` only after an `edited` result.

- [ ] **Step 1: failing tests**: `test/journal.test.mjs` — `shots.mjs capture --base-url …` gives a `shots` entry, `shots.mjs publish` does not. `test/alive.test.mjs` — `phaseOf`: plan sub-agent then build sub-agent → `ecriture` with the build entry's time ; then `final-review` → `relecture` ; then `shots` → `captures` ; a `grilling` run → null ; entries of an earlier run ignored ; `markPhase` replaces an existing note ; `heartbeat` with a fresh beat stamp but a new phase launches a beat (fake `launch`), with the same phase does not ; `beat` with a fake `gh` sends a PATCH whose body has both notes.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** → PASS.

### Task 5: Agent instructions (sources in `agent/`, never `.factory/`)

- `agent/stages/build.md` step 0: top of the range at most **2 times** the bottom ; measured references small ~12, medium ~25, large ~45 min ; remove « Si en cours de route tu dépasses le haut de ta fourchette, publie une nouvelle estimation… » ; add one sentence: the board keeps the remaining time itself and follows the phase from the journal (`[kind:…]` of the sub-agents), nothing to publish for it ; republish only when the size changes.
- Fast lane (step 3 « petite » and step 5): only the `files` exit republishes (`size=medium`) ; the `sensitive` and `short-check` exits no longer publish an estimate (remove « Quelle que soit la raison de la sortie… » and the « publie une nouvelle estimation » of `short-check`).
- `agent/stages/ui-polish.md`, `hunt.md`, `audit.md`: remove the « Si tu dépasses le haut de ta fourchette, publie une nouvelle estimation » sentences. `agent/AGENT.md` size-change rules stay.

- [ ] **Step 1: failing tests**: `test/fast-lane.test.mjs` — replace the test « leaving the fast lane for any reason publishes a new estimate » by « only a size change republishes an estimate »: the small section still has `lane exit files` and `size=medium` ; no file of `agent/stages/` matches `/dépasses le haut de ta fourchette/` nor `Quelle que soit la raison de la sortie` ; build.md step 0 contains `2 fois` and not `2,5 fois`.
- [ ] **Step 2:** → FAIL. **Step 3:** edit the texts. **Step 4:** `npm test` → all green.

## Acceptance criteria → tasks

| Spec criterion | Covered by |
|---|---|
| 1 time goes down without a new message | T1 « goes down » + 60 s redraw (existing tick) |
| 2 overrun « encore environ … », ≥ 5 min | T1 overrun tests, T2 timeLine, T3 e2e |
| 3 high ≤ 2 × low | T1 grid test + parseEstimate cap |
| 4 < 10 min → one figure | T1 « one figure » |
| 5 phase on the step line, drop at relecture | T1 phase test, T2 stepName/phaseFrom, T3 e2e, T4 signal |
| 6 defaults 25 / 2 / 5 | T1 defaults tests |
| 7 « Ensuite » ≈ 40 min for a medium spec | T1 yours test |
| 8 review compared with reviews only | T1 history/group tests |
| 9 phone 320–390 px | T3 phone-widths fixture card |

Commit once at the end with every file named (`git add <files>`), never `git add -A`.
