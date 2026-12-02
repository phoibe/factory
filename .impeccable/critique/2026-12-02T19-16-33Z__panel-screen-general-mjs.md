---
target: "Réglages généraux, Revues allégées hint (#678)"
total_score: 30
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 0
target_identity: "file:/home/user/factory/panel/screen-general.mjs"
target_fingerprint: "sha256:a989ad7b562d8f78e509608a1cfbafba2e40023dfd07f68ee6e461c13f991f46"
target_path: /home/user/factory/panel/screen-general.mjs
timestamp: 2026-12-02T19-16-33Z
slug: panel-screen-general-mjs
---
# Critique — Réglages généraux, hint of « Revues allégées » (#678), 2026-12-02

⚠️ DEGRADED: single-context (no sub-agent tool exposed to this run; Assessment A written and closed before the detector and the overlay were run, then Assessment B)

Target: `panel/screen-general.mjs`, the one change of the branch: the grey hint under « Revues allégées » now reads « Relecture finale d’une petite demande et relectures après correction à l’effort moyen au plus. »
Browser: Chromium, panel served by the e2e fixture (`withPanel`, fake GitHub), desktop 1280×900 and phone 390×844, light and dark.
Rule recalled to the critique: « Textes à l’écran » (`.factory/stages/design-pass.md`): any text that explains how the screen works is a defect, unless the owner asked for it.

Score: 30/40 (no P0/P1, no re-critique). Previous: 30/40 (#570).

## Fixes applied
1. [P3] On a phone the hint ended on « au plus. » alone on its third line. « moyen au plus » is now held together by non-breaking spaces; the phone shows « Relecture finale d’une petite demande / et relectures après correction à / l’effort moyen au plus. ». Desktop unchanged (2 lines).

## Kept on purpose
- The hint itself: its wording is validated verbatim by the owner in the spec of #678, and DESIGN.md « Réglages généraux » lists it as one of the only allowed help sentences (exception to « Textes à l’écran »). It is also shorter than before (one sentence instead of two) and no longer explains a mechanism the box no longer controls.
- Curly apostrophes on screen vs straight ones in DESIGN.md: the panel uses ’ everywhere; DESIGN.md quotes all panel texts with '.

## Layout check (DESIGN.md « Mises en page », Réglages généraux)
The row matches: box, bold label, grey hint under it at the roles’ help width (44ch, 384 px on desktop; 289 px on a phone), last row of « Modèles » before the claude.ai note. DESIGN.md already carries the new sentence. Nothing to add.

---
# Assessment A (design review)

## Design specificity verdict
Unchanged: the row is the panel’s own checkbox row (box, bold label, grey 13 px hint at the role-help measure), inside the framed « Modèles » block. Nothing generic was introduced; only words changed.

## Nielsen scores
| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of status | 3 | « Modifications non enregistrées » line after toggling; no per-row changed cue |
| 2 | Match real world | 3 | « relecture finale », « petite demande », « effort moyen » are the owner’s words; « relectures après correction » is precise |
| 3 | User control | 3 | Unsaved choice kept, Enregistrer sticky |
| 4 | Consistency | 3 | Same row form and measure as the five role helps and « Se passer de Fable » |
| 5 | Error prevention | 3 | Greyed at 55 % when settings are unreadable |
| 6 | Recognition | 3 | The hint now says exactly what the box changes (the effort cap), nothing it no longer does |
| 7 | Flexibility | 3 | Modes + per-role lists |
| 8 | Minimalist | 3 | One sentence instead of two; the block remains text-heavy overall (role helps, claude.ai note) |
| 9 | Error recovery | 3 | Unreadable settings: short alert that says what to do |
| 10 | Help | 3 | Help limited to the sentences DESIGN.md allows |
| **Total** | | **30/40** | Good |

## Cognitive load
Low for this row: one binary choice, one sentence. The sentence is dense (two subjects joined by « et », one shared cap), readable in one pass.

## What’s working
1. The hint lost the « 2ᵉ et 3ᵉ relectures limitées aux corrections » part, now untrue: no stale claim on screen.
2. Same width and colour as the other helps; 2 lines on desktop, 3 on a phone, no overflow.

## Priority issues
1. [P3] Phone: « au plus. » left alone on the last line (3rd line), which weakens the cap the sentence is about. Fix: non-breaking spaces in « moyen au plus ». Suggested: typeset. **Fixed.**

## Persona red flags
- Pierre on phone: the row fits 390 px, box 18 px inside a 44 px-high label target; reads the hint in one glance.
- Keyboard / screen reader: box named by « Revues allégées », described by the hint (`aria-describedby="economy-help"`).

## Minor observations (out of scope, not fixed)
- The claude.ai note under the roles runs ~95 characters a line on desktop (`max-width: 65ch` in Geist 13 px) — not touched by this change.
- The hint is not part of the label: clicking it does not toggle the box (same as before #678).

---
# Assessment B (detector + browser)

- CLI `impeccable detect --json panel/index.html panel/screen-general.mjs`: 5 findings, none on this row: broken-image (empty `<img>` filled at run time), overused-font Geist (DESIGN.md choice), pulsing-dot ×2 (chat typing dots), repeating-stripes-gradient (advisory). Same family as #544/#570: false positives for this change.
- Overlay injected in the page (CSP bypassed in the test browser only), Réglages généraux open: desktop 2 findings (overused-font; line-length ~95 chars on `.models-note`, out of scope), phone 1 (overused-font).
- Measures, both themes: no horizontal scroll (1280/1280, 390/390); hint 13 px / 19.5 px, width 384 px desktop (= role helps), 289 px phone; colour #5F6368 light, #9AA0A6 dark (AA, same tokens as the role helps).

Questions skipped: run autonome de la factory
