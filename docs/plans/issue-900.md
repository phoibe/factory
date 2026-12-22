# Daily model catalog update (issue #900) Implementation Plan

> **For agentic workers:** the code is already on the working tree; this plan documents it. Steps use checkbox syntax, all checked.

**Goal:** the model catalog and price update runs now, then every day, keeps its guards, and publishes nothing on a day without news.

**Architecture:** the scheduled workflow runs `node scripts/models.mjs --latest`, which rewrites the catalog (`scripts/lib/models.mjs`) and the price table (`scripts/lib/prices.mjs`) through pure text-in/text-out functions. The workflow proposes both files on one fixed branch and skips the push when that branch already holds them.

**Tech Stack:** Node (`node:test`), GitHub Actions, `gh`.

**Spec:** issue #900 of factory.

## Global Constraints

- Guards kept: no family or price line is ever removed, no version is downgraded, both files stay untouched when the site is down or unreadable.
- One open pull request at a time, on branch `models-update`, titled « Mise à jour des modèles »; completed, never duplicated.
- Cron `23 6 * * *`. Cache writes stay priced from the input: × 1.25 (5 min), × 2 (1 h).

## Review Focus

- A row whose input cannot be found from the × 1.25 and × 2 amounts is dropped (`readRow` returns null), never guessed.
- A page-script blob naming a version near stray amounts must not win the « first row » of that version.
- An older minor of a known family (Opus 5, Fable 5.1) listed on the pricing page is not appended.
- A family the docs mark « (Verification required) » gets neither a catalog line nor a price.
- First run on a branch that does not exist yet: `git fetch` fails quietly and the push goes ahead.

## Files

- `.github/workflows/models.yml`: schedule, fixed branch, skip when nothing new, title.
- `scripts/lib/prices.mjs`: `readRow`, `parsePrices`, `updatePrices`, today's two price lines, `PRICES_DATE`.
- `scripts/lib/models.mjs`: `parseModelIds`, today's two versions.
- `scripts/models.mjs`: `updatePrices({ …, catalog = CATALOG })` prices only catalog families.
- `test/prices.test.mjs`, `test/models.test.mjs`: one new case per point below.

## Tasks

- [x] **1. Workflow, daily and quiet.** Cron `23 6 * * *`; `branch="models-update"`; before pushing, `git fetch --depth=1 origin "$branch"` then exit 0 when `git diff --quiet FETCH_HEAD -- scripts/lib/models.mjs scripts/lib/prices.mjs`; title « Mise à jour des modèles ». Test: « the update runs every day on one branch and pushes nothing new ».
- [x] **2. `parsePrices`, order-independent.** The page now reads input | output | 5m write | 1h write | cache read. `readRow(model, five)` → `{ model, input, output, cacheRead }` or `null`: the input is the amount whose × 1.25 and × 2 are also in the row; of the two left, the smaller is the cache read, the larger the output. `plausible` still applies. Test: « parsePrices reads the columns whatever their order, from the cache-write multipliers » (new and old orders, script blob rejected).
- [x] **3. `updatePrices` (lib), major and minor.** `parts(model)` → `{ family, version }` with `version = major × 1000 + minor`; a found version is appended only when it is at least the table's lowest for its family. Test: « updatePrices appends no older minor version of a family either ».
- [x] **4. Verified-only families left out.** `parseModelIds` skips every family named in « Claude <Name> <v> (Verification required) »; `updatePrices` of `scripts/models.mjs` keeps only prices whose family is in the catalog file, and logs « added » only for a line really written. Tests: « a family whose documentation says « Verification required » is not read », « the script prices only the families of the catalog ».
- [x] **5. Today's run.** Catalog: Opus 5.5 → 5.6, Sonnet 5.5 → 5.6. Prices appended with `since: '2026-12-22'`: `claude-opus-5-6` 4/20/0.2, `claude-sonnet-5-6` 2/10/0.1; `PRICES_DATE = '2026-12-22'`; older lines kept. The « no price » test now uses `claude-opus-9-9`.
- [x] **6. Verify.** `npm test`, `npm run test:a11y` and `npm run test:e2e` on the final tree, plus the review fix (log loop) with its test.
