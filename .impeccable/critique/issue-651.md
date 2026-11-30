# Critique — jauges du haut (#651)

Method: two isolated sub-agents (A: design review, B: detector + browser evidence), synthesized by the pilot.
Questions skipped: run autonome de la factory.

## Design Health Score (first critique): 26/40

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 2 | Stale/refused gauge looks like a normal one; failed dispatch leaves « relevé en cours… » forever |
| 2 | Match with real world | 3 | « indisponible » gives no reason |
| 3 | User control | 3 | Read-only; back from Consommation goes to Réglages généraux |
| 4 | Consistency | 3 | Second line alternates between reset date and age |
| 5 | Error prevention | 2 | 85 % orange fill weaker than the normal grey (1.27:1 light, 1.75:1 dark) |
| 6 | Recognition vs recall | 2 | Refused-key sentence points to an unlinked page |
| 7 | Flexibility | 3 | — |
| 8 | Minimalist design | 3 | Gauges run together on phone (2 px gap) |
| 9 | Error recovery | 2 | Key renewal path not linked |
| 10 | Help | 3 | — |

## Agreement (A and B)
- P1 Orange fill (`--warn-line`) is the weakest bar: fails 3:1 non-text contrast; emphasis inverted (A P1-1, B1).
- P1 Refused-key sentence long (5 bold red lines on phone), describes the top bar, unlinked pointer (A P1-2, B §4).
- P2 Stale bar same grey as normal (A P2-1, B2).
- P2 Gauges run together on phone, 2 px gap (A P2-2).
- P2 One-line form never shown at usual desktop widths; bar wraps at ~1000 px (A P2-3, B5, B6).
- B only: bars have different lengths (76 px vs 32 px) so they cannot be compared (B3); names truncated at 390 px when the age shows (B4).
- B only (« Textes à l'écran »): the « missing » sentence « Rien à faire de votre côté : la factory réessaie toute seule » explains system behaviour.

## Detector
CLI: 8 findings on index.html + style.css, all pre-existing or false positives (lightbox src set at runtime, chat typing dots, Geist font, side-tab) except `design-system-font-size` style.css:887 (12 px gauges, asked by DESIGN.md on phone). In-page: 1 finding (overused font), nothing on the gauges.

## Re-critique (single assessment, after fixes): 30/40
Fixed: orange contrast (new `warn` token, 4.02:1 light / 6.56:1 dark), refused-key sentence shortened with a « Renouveler la clé » link, hatched stale bar, 12 px phone gap, equal bar widths, no truncated names at 390/360 px, minimum visible fill, right buttons never pushed.
Found again and fixed without a new critique: age hidden at ~1180–1260 px (gauges now take their own row there), bare « 20 min » now « il y a 20 min ».
Remaining (P3): one-line gauges close to « Outils Mac » at ~1680 px; values under ~19 % draw the same minimum bar; at 360 px a « Tous moteurs » of 104 % or more can be cut.
