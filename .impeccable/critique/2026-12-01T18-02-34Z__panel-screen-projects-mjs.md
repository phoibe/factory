---
target: project list unread badge
total_score: 29
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 0
target_identity: "file:/home/user/factory/panel/screen-projects.mjs"
target_fingerprint: "sha256:8b7ea1028929594b9443208bba864694d13ce6f02f2be81dde7c4aaf6455990c"
target_path: /home/user/factory/panel/screen-projects.mjs
timestamp: 2026-12-01T18-02-34Z
slug: panel-screen-projects-mjs
---
Method: dual-agent (A: design review sub-agent · B: detector/browser sub-agent)

# Critique — unread answers count in the project list (#665)

## Design Health Score
| # | Heuristic | Score | Key Issue |
|---|---|---|---|
| 1 | Visibility of System Status | 3 | Count appears live and clears on reading; stale count after a failed check is silent (spec choice) |
| 2 | Match System / Real World | 3 | « nouvelle réponse », correct plural |
| 3 | User Control and Freedom | 3 | Reading clears it; no "mark read" needed |
| 4 | Consistency and Standards | 3 | Same badge in list and tab; grey count chips vs ink badge distinction is implicit |
| 5 | Error Prevention | 3 | Never shows 0; status dot untouched |
| 6 | Recognition Rather Than Recall | 3 | On phone no hover title; meaning relies on the tab badge |
| 7 | Flexibility and Efficiency | 2 | Row with a number opens « Suivi », answer is 3 taps away (spec: out of scope) |
| 8 | Aesthetic and Minimalist Design | 3 | Ink discs are the heaviest marks in the column |
| 9 | Error Recovery | 3 | Silent keep-last-known |
| 10 | Help and Documentation | 3 | title/aria-label only, nothing more needed |
| **Total** | | **29/40** | **Good** |

## Design Specificity Verdict
LLM: on-system and disciplined — reuses the existing `.badge` (one form, one meaning, two places), stays outside blue/red, follows the DESIGN.md header priority (red/blue > orange > ink). The disc itself is a category-default unread bubble.
Detector: 9 findings in panel/ (overused-font ×3, pulsing-dot ×2, side-tab, broken-image, repeating-stripes-gradient, design-system-font-size), none in the changed code; most are known/false positives. Overlay (with CSP bypass in the test browser): 1 anti-pattern, overused-font. Contrast 14.85–19.18 in both themes; no overflow at 390 px; long name ellipsised before the badge.

## Priority issues
- [P2] Ink discs outweigh 8 px status dots when several rows have unread answers. Not changed: the owner validated « exactement le même petit nombre que celui de l'onglet Agent ».
- [P2] A row with a number opens « Suivi », not the answer. Not changed: explicitly out of scope in the validated spec.
- [P3] Phone ink dot is 8 px, smaller than `.pdot-warn`; can read as a stray pixel. Kept: same 8 px as the red and blue dots it replaces on the arrow (DESIGN.md « Point d'état »).

## Persona red flags
- Pierre on phone: dark dot says "something elsewhere" but not where; one more tap to open the list (as specified).
- Screen reader: row name reads "r 1 nouvelle réponse" — good.

## Minor observations
- Phone header truncates « alpha » to « alp… » — pre-existing, not caused by this change.
- Number + « ! » pairing at the row end was checked in e2e, not in the critique screenshots.

Questions skipped: run autonome de la factory
