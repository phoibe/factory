# Folded warnings on a phone Implementation Plan

> Written after the code: the request started as a small one (no plan) and passed three source files when the engine's
> ceiling was first raised (raised again after merging `main` with #992). It records the decisions, so a later change knows them.

**Goal:** on a phone, only the first orange warning shows above the project; the others fold behind « 2 autres avertissements ».

**Architecture:** the four warning boxes keep their ids and their own drawing code, and move into one `#alerts` container. One
observer of their `hidden` attribute counts them and places the line under the first shown one. The width is decided by CSS alone.

**Spec:** `docs/specs/993-telephone-plusieurs-avertissements-ne-cachent-plus-a-vous-de.md`

## Global Constraints

- Order unchanged: `runner-alert`, `disk-alert`, `wake-alert`, `deploy-alert`. Phone: 600 px and less.
- « 1 autre avertissement » / « 2 autres avertissements », non-breaking space after the number, 44 px high.
- Folded at each opening; once open, stays open whatever comes or goes; folded again on logout.

## Review Focus

- The observer must never wake itself: write `hidden` only when it changes.
- On the « Agent » tab, neither the warnings nor the line show.
- The line moved under a new first warning keeps the keyboard focus.

### Task 1: the folded line

**Files:** `panel/index.html`, `panel/style.css`, `panel/screen-header.mjs` (`foldAlerts()`, `openAlerts(open)`), test `e2e/alert-fold.e2e.mjs`.

- [x] Failing journeys: folded, unfolded with working buttons, count that follows, next one takes the place, focus, logout, 320–390 px, desktop unchanged.
- [x] Implement, then `npm run test:e2e -- e2e/alert-fold.e2e.mjs` passes.

### Task 2: what the change touches

**Files:** `e2e/phone-widths.e2e.mjs` (unfolds the line before measuring), `DESIGN.md`.

- [x] The journeys of each warning, the phone widths, the panel's unit tests and a11y pass.
