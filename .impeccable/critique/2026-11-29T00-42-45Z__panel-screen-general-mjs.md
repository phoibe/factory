---
target: "Réglages généraux (#643)"
total_score: 30
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/home/user/factory/panel/screen-general.mjs"
target_fingerprint: "sha256:cd24395f1ea972090cdc8f4f75bea4640073e04f582459d2f629077cb89db347"
target_path: /home/user/factory/panel/screen-general.mjs
timestamp: 2026-11-29T00-42-45Z
slug: panel-screen-general-mjs
---
# Critique — Réglages généraux et Consommation (#643), 2026-11-29

Method: two isolated sub-agents (A: design review, B: detector + browser evidence), then one single-assessment re-critique after fixes (P1 found). Chromium, fake GitHub (`withPanel`), 1280 and 390 px, light and dark.

Score: 29/40 → 30/40.

## Nielsen scores (first critique)
| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of status | 2 | Disabled « Se passer de Fable » looked enabled; focus lost after each change |
| 2 | Match real world | 3 | Plain French modes; some role help still says « PR » / « review » |
| 3 | User control | 3 | Nothing applies before « Enregistrer »; a custom grid can't be recovered once a mode is picked |
| 4 | Consistency | 3 | Disabled button not greyed; checkbox help over the 65-char line rule |
| 5 | Error prevention | 3 | Efforts stop at Très élevé; button that looks clickable but does nothing |
| 6 | Recognition | 3 | Mode name read back from the lists |
| 7 | Flexibility | 3 | One choice sets 10 lists; one click swaps Fable out |
| 8 | Minimalist design | 3 | Mode row looked like a sixth role row |
| 9 | Error recovery | 3 | Unreadable-settings guard, no retry (unchanged) |
| 10 | Help & docs | 3 | Only the two owner-validated grey sentences |
| **Total** | | **29/40** | |

## Priority issues (first critique) and fixes
- [P1] Disabled « Se passer de Fable » identical to enabled → all disabled controls of the page at 55 %, default cursor, no hover border.
- [P1] « Très élevé » clipped to « Très éle » on phone → effort list fixed at 120 px on phone; all rows stack together below 420 px.
- [P2] Focus lost to <body> after a change → focus restored (to « Mode » when the button becomes disabled).
- [P2] « Revues allégées » help ~106 chars per line → both grey sentences capped at 44ch like role help.
- [Minor] Mode row not separated → 24 px before the first role.

## Re-critique (30/40)
All five fixed. New: [P2] phone rows uneven (effort width followed its text) → fixed (fixed width, one breakpoint for all rows); [P3] « 2ᵉ » alone at line end → non-breaking spaces; [P3] « Enregistrer » greyed here but not on the project « Paramètres » tab → kept (DESIGN.md rule for this page), noted as a remaining point.

## Detector
`impeccable detect panel/`: 7 findings, all pre-existing (Geist font, pulsing dots, blockquote side tab, img without src), none in the #643 changes. In-page overlay: only a pre-existing line-length on `.models-note`.

## Kept on purpose
- The two grey sentences: validated verbatim by the owner in the spec (exception to « Textes à l'écran »).
- « Personnalisé » on a fresh install: validated in the spec.

Questions skipped: run autonome de la factory
