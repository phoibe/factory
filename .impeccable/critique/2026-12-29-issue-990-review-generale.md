---
target: "panel, every screen (Review générale #990)"
total_score: 26
max_score: 36
first_score: 26
na_heuristics: 10
p0_count: 0
p1_count: 2
target_path: /home/user/factory/panel/index.html
timestamp: 2026-12-29T10-30-00Z
slug: panel-index-html
---
Method: dual-agent (A: design review on screenshots + source · B: detector CLI + axe-core, contrast, overflow, touch targets, focus and field borders from 320 to 1440 px, light and dark), isolated sub-agents; one light re-check after the fixes.
Screens: every screen of e2e/phone-widths.e2e.mjs, plus: full, empty, loading and failed boards, release and gap windows, Stack technique, Agent (empty, answered, unsent, read token), advanced, changed and refused settings, ideas, finished cards, empty pile.

## First critique: 26/36 (help n/a: screen-text rule)

| # | Heuristic | First | Re-check |
|---|---|---|---|
| 1 | Visibility of status | 3 | 3 |
| 2 | Match with real world | 2 | 2 |
| 3 | User control | 3 | 3 |
| 4 | Consistency | 3 | 3 |
| 5 | Error prevention | 3 | 3 |
| 6 | Recognition | 3 | 3 |
| 7 | Flexibility | 3 | 3 |
| 8 | Aesthetic & minimalist | 3 | 3 |
| 9 | Error recovery | 3 | 3 |
| 10 | Help | n/a | n/a |

The total does not move: the fixes are real but stay inside each « 3 ». (#985 gave 31/36 an hour earlier: another reviewer, stricter on wording and on several notices at once.)

## Issues and what was done
- [P1] Several orange notices push « À vous de jouer » off the first screen → one row each on a computer, none on the Agent tab; phone: request #993.
- [P1] The save failure message covered « Enregistrer » → it stands above the bar.
- [P2] Buttons past the margin at 320 px; « go » on a spec with nothing to read → « Lire »; a stuck card said « en cours » and had no button → « Débloquer »; heavy « Plus » menu whose end was hidden → flat, all entries visible; placeholder cut at 320 px; conversation header on three rows on a tablet; « runner » in a notice; the bottom of « Plus » opened another window (B). → all fixed.
- [P3] Space under the logo on phone, remaining steps invisible on blue and red cards, « 29 / déc. », « « / go » », hollow bullets, « Relancer » too close, « Passer en tête » out of line, white « Enregistrer » with changes, loud empty board, wide loading cards, touch areas of links in the pile and the gap window. → fixed.
- Re-check: « Outils Mac » centred, « Relancer » off-centre, no hover in the menu → fixed.

## Kept
- Menu names, « En ligne ✅ » and the sentences of the token cards: fixed by validated requests (#395, #689, #736, #737).
- Four arrow designs, boxed buttons of the top bar, « · » at a line end, the failure text only in the passing message.

## Detector (B)
22 findings, none real (Geist, lightbox, typing dots, hatching, blockquote bar, issue numbers in comments, documented sizes). axe: 0 violation. No sideways scroll, no text under 12 px, all field borders at 3:1 or more.

Questions skipped: run autonome de la factory
