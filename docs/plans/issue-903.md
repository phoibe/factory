# Traversal detail by stage (issue #903) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** under the board's « Traversée moyenne », a collapsed « Détail » opens four lines (File d'attente, Construction, Contrôles, Fusion), each the mean over the same 20 latest delivered requests, longest first.

**Architecture:** the existing traversal is split, no new setting or mechanism. `panel/traversal.mjs` (pure, shared) sweeps the label events once and returns minutes per stage; the relay records them with each entry and gives them to old entries from the PR page it already reads; the panel draws them.

**Tech Stack:** Node ES modules, `node:test`, Playwright e2e. **Spec:** issue #903 (saved by `node .factory/scripts/specs.mjs save 903`).

## Global Constraints

- Start = first `labeled` `factory:queued` OR `factory:building`; end = merge. Owner waits (`factory:visual-review`, `factory:acceptance`) count nowhere.
- Stages: queue = `factory:queued` on; checks = `factory:checks` on (dev-server wait included); merge = from the last `unlabeled factory:checks` (clamped to [start, merge]) to the merge; build = everything else. Owner wait wins over every stage.
- The four stages sum to the total (rounding aside). Line copy: `Construction · 24 min`, units via `minutes()` with `\u00a0` before « min ».
- No project name other than factory anywhere (tests, commits). PR summary carries `node scripts/engine-size.mjs --base origin/main`.

## Review Focus

- `factory:checks` removed and put back (a red then a fix): merge starts only at the LAST removal; earlier gaps are build.
- Owner wait overlapping `factory:checks`: excluded once, not counted in checks.
- Request queued but never built (`factory:queued` only, then merged): total and stages still computed from the queue start.
- Old entry whose PR is not in the page: kept with `minutes`, no `stages`; `stageLines` averages only entries with `stages`, null when none.
- Phone 320 px: « Détail » and the four lines never cut nor scroll sideways; hidden on the Agent tab; reset on logout.

### Task 1: stages in `panel/traversal.mjs`

**Files:** Modify `panel/traversal.mjs`; Test `test/traversal.test.mjs`.
**Produces:** `traversalStages({ events, mergedAt }) → { queue, build, checks, merge } | null` (minutes, rounded); `traversalMinutes` unchanged signature, now starting at queued-or-building; `stageLines(state) → [{ name, minutes, text }] | null` sorted by minutes desc (names « File d'attente », « Construction », « Contrôles », « Fusion »).

- [ ] Tests: `stages split queue, build, checks, merge`; `stages sum to the total ±2`; `the traversal starts at factory:queued`; `merge counts from the last end of checks`; `owner waits count in no stage`; `stageLines: means over entries with stages, longest first, null without`. Run `node --test test/traversal.test.mjs` → FAIL.
- [ ] Implement: one sweep over sorted events, classifying each interval (owner wait → skip; queued on → queue; checks on → checks; t ≥ last checks removal → merge; else build). `traversalMinutes` = rounded sum of the raw ms. Run → PASS. Commit.

### Task 2: record and upgrade in `scripts/relay/traversal.mjs`

**Files:** Modify `scripts/relay/traversal.mjs`; Test `test/relay-traversal.test.mjs`.
**Consumes:** `traversalStages`. **Produces:** entries `{ issue, mergedAt, minutes, stages }`.

- [ ] Tests: `a delivered request is recorded with its stages`; `an old entry gets its stages from its merged PR in the page already read`; `an old entry whose PR is not in that page is kept without stages`. Run `node --test test/relay-traversal.test.mjs` → FAIL.
- [ ] Implement: `entryOf` adds `stages`; one helper reads `gh.listClosedPullsPage(1)` (keep the `// one page:` comment) for both `backfill` and `upgrade(saved, pulls)`, which rebuilds `entryOf` for entries without `stages` whose PR (`branchIssue(p) === e.issue`, merged) is found, and keeps the others as they are. Upgrade only reads that page when some entry lacks `stages`. Run → PASS; `npm test` green. Commit.

### Task 3: panel « Détail »

**Files:** Modify `panel/index.html` (after `#traversal-line`, line 58), `panel/suite.mjs` (`drawSuite`, `onReset`), `panel/style.css` (near 754–770); Test `e2e/traversal.e2e.mjs`, `e2e/phone-widths.e2e.mjs:193`.
**Consumes:** `stageLines`.

- [ ] Tests: e2e `« Détail » opens four lines, longest first` (entries with `stages`, assert order and `Construction · … min`); hidden when no entry has stages; phone-widths fixture entry gets `stages` (one of 754 min, « 12 h 34 »). Run `node --test e2e/traversal.e2e.mjs` → FAIL.
- [ ] Implement: `<details id="traversal-detail" hidden><summary class="suite-run">Détail</summary><ul id="traversal-stages" data-session></ul></details>`; `drawSuite` fills the `<li>`s and sets `hidden` when `stageLines` is null or the traversal line is hidden; `onReset` hides it, sets `open = false`, empties the list; CSS quiet (muted, no bullets), `body:has(#tab-chat[aria-selected="true"]) #traversal-detail { display: none; }`. Run `npm test`, `npm run test:a11y`, `npm run test:e2e` (with `set -o pipefail`) → PASS. Commit.

### Task 4: docs

**Files:** `GLOSSARY.md:419-421` (« Traversée »: the start « prête à être construite » = file d'attente, and the detail by four stages); `DESIGN.md:218` (the « Détail » under the line); spec via `node .factory/scripts/specs.mjs save 903`. Factory has no CHANGELOG: no entry.

- [ ] Edit, save spec, commit. PR body: engine-size section with the expected effect on duration (none: display only).
