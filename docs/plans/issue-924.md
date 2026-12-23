# Issue #924: compact project header (variante 2)

**Goal:** the project header goes from ~320 px to ~120 px: row 1 = project name + « Plus » (+ « Mise en production » when shown); row 2 = one wrapping line of states separated by « · ». « Nouvelle fonctionnalité » and « Signaler un bug » are gone.

**Approach:** restructure `.project-head` into three children, make `<details id="more">` a real dropdown at every width, remove the two links and `placeNewFeature`, then restyle the states as inline items.

## Files
- `panel/index.html` (lines ~53-71): new structure:
  `.project-head` > `div.head-title` (h1 only, **stays first child**: the chat-fullscreen rules at style.css ~936 and the #692 rule ~813 rely on `.project-head > div:first-child`) · `div.actions` (`#release`, `#more`) · `div.head-meta` (`.project-sub-line`, `#suite-line`, `#traversal-line`, `#traversal-detail`, `.site-line`; `flex-basis: 100%`).
  `#general-review`, `#ui-polish`, `#stack-open` move *statically* into `#more-menu` (in that order) and lose `data-menu`. Delete `#new-feature` and `#new-bug`. Keep every `data-session` as is.
- `panel/app.mjs` 51-52: delete the two `href` assignments.
- `panel/screen-header.mjs`: delete `placeNewFeature` and its calls (~263, ~547). `placeMenu()`: on a phone the moved `data-menu` items (site-line, then the top-bar items) are inserted **before** the three static buttons for project items / after them for factory items, keeping today's phone order; on a computer they go home. `$('more').open = false` at every width (not `!phone`). `closeMore` and the `toggle` max-height fit apply at every width (drop the `phoneMq.matches` guards). Per the panel rules: no new module-level memory (if any, `onReset`).
- `panel/traversal.mjs` ~63: `Traversée moyenne :` → `Traversée :`.
- `panel/style.css`:
  - `.more`/`.more > summary`/`.more-menu`: move the phone dropdown rules (~596-603) out of the media query (base rules), so the menu floats `position:absolute; right:0` at every width (`.more { position:relative; flex:none }`). Drop the `display:contents` plumbing (~592-594).
  - `.project-head { align-items:center; flex-wrap:wrap; gap:8px 16px; margin-bottom:12px }`; `.head-title { flex:1 1 auto; min-width:0 }`.
  - `.head-meta { flex-basis:100%; display:flex; flex-wrap:wrap; align-items:baseline; column-gap:8px; color:var(--muted) }`; its `p` children `margin:0; display:inline-flex/inline`; separators by CSS: `.head-meta > :not([hidden]):not(.traversal-detail) ~ :not([hidden]):not(.traversal-detail)::before { content:'·' }` (plus hide an empty `.project-sub-line` on phones with `:has`); `.traversal-detail[open] .traversal-stages` takes a full row. Keep tone colours (`#suite-state`, `#traversal-line[data-tone]`) and the Agent-tab hiding (~754, ~761). Drop the `.site-line .quiet-link` 12px padding on desktop inside the meta line (keep 44px targets in the phone menu).
  - Delete every `#new-feature` rule (~551, 604, 609) and `.actions .button:first-child` bold (~541) that targeted it.
  - Phones (≤600 px): name + « Plus » on one row (name shrinks with « … »); with `#release` shown, `.actions` takes its own full row as today (#343). Check 320-390 px (CLAUDE.md: no overflow, no cut text, no orphan « · » / « : » at line start; use `&nbsp;` inside groups).
- Docs: grep `DESIGN.md`/`docs/` for « Nouvelle fonctionnalité » in the header and update.

## Tests first (new journey `e2e/compact-header.e2e.mjs`, withPanel)
1. 1280×800, project with suite state, traversal entries, prod-gap and runs shown: `.project-head` height < 150 px; `#new-feature`, `#new-bug` count 0; no link named « Nouvelle fonctionnalité » / « Signaler un bug ».
2. 1280 wide: « Plus » summary visible, menu closed by default; opened, `#more-menu` buttons read `['Review générale','Amélioration UI','Stack technique']`; Escape and an outside click close it; the menu box lies inside the viewport.
3. 1280 wide: `#project-name` and `#more > summary` share a row (same top ±4 px); `#suite-line`, `#traversal-line`, `.site-line` share one row; `#release` (approval project) is `#more`'s previous sibling.
4. 320/360/390 px: « Plus » holds the three buttons + site-line links; no horizontal scroll (phone-widths `cuts` already covers « Suivi » and « Menu Plus »; add an entry if the structure needs it).
5. e2e/traversal.e2e.mjs: expect « Traversée : 42 min · objectif < 30 min ».
Unit: extend `test/panel-site-line.test.mjs` (or new `test/header-compact.test.mjs`): index.html has no `new-feature`/`new-bug`, the three buttons sit in `#more-menu` in order, no `placeNewFeature` in screen-header.mjs.

## Existing tests to adapt
- `e2e/phone-release.e2e.mjs`: drop the « Nouvelle fonctionnalité » journeys; keep « Mise en production » on the top line next to « Plus ».
- `e2e/release.e2e.mjs` (26, 32-39), `e2e/production-gap.e2e.mjs` 58: wait for `#more > summary`; adjacency becomes `#release + #more`.
- `e2e/agent-fullscreen.e2e.mjs` 37-90: use `#more > summary` visibility instead of the removed link.
- `e2e/quota-gauges.e2e.mjs` 146, 337, 389-396: replace `feature` box by `#more > summary` / `#release`.
- `e2e/framing-button.e2e.mjs` 35, `e2e/agent-tab.e2e.mjs` 17: list without « Signaler un bug ».
- Desktop clicks on the three buttons now open « Plus » first: `e2e/stack.e2e.mjs`, `e2e/general-review.e2e.mjs`, `e2e/ui-polish.e2e.mjs` (grep `Review générale|Amélioration UI|Stack technique` in e2e/ for others). `#general-review + #ui-polish + #stack-open` still holds.
- Leave `panel/chat.mjs:21` and `e2e/confirm-request.e2e.mjs` alone (chat quick prompt, not the header link).

## Finish
`npm test`, `npm run test:a11y`, `npm run test:e2e` on the final tree (`set -o pipefail`); screenshots at 1280 and 320/390. PR body: `node scripts/engine-size.mjs --base origin/main` section (expected effect on traversal duration: none).

## As built
- Phones: with `#release` shown, `.actions` takes its own full row under the name whatever the count (a shared row moved the first « go » when the count appeared, #343); without it, the name and « Plus » share the top row.
- Design pass added a chevron to « Plus », quiet `#site` in the meta line, and Escape inside the menu focuses its summary.
- CSS kept at the engine ceiling by merging redundant rules.
