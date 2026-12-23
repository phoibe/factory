---
target: "en-tête du projet (#924)"
total_score: 27
max_score: 36
na_heuristics: 10
p0_count: 0
p1_count: 2
target_identity: "file:/home/user/factory/panel/index.html"
target_fingerprint: "sha256:3ded2282eaf3c05fa4298d344918a641e471b055dc85ac57d10bec6606670bba"
target_path: /home/user/factory/panel/index.html
timestamp: 2026-12-23T14-54-56Z
slug: panel-index-html
---
Method: dual-agent (A: design review sub-agent · B: detector + browser sub-agent)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 4 | Suite, traversée, site visible at a glance; red stays red |
| 2 | Match System / Real World | 3 | « 2 en parallèle », « objectif < 30 min » are learned vocabulary |
| 3 | User Control and Freedom | 3 | « Plus » closes on Escape / outside click (verified by e2e) |
| 4 | Consistency and Standards | 2 | Three link styles on one line (solid bold #site, dotted actions, muted quiet links) |
| 5 | Error Prevention | 3 | « Voir » and « Lancer » adjacent |
| 6 | Recognition Rather Than Recall | 3 | « Plus » had no sign it opens a menu |
| 7 | Flexibility and Efficiency | 3 | The three requests one click deeper (accepted by the owner) |
| 8 | Aesthetic and Minimalist Design | 3 | Opening « Détail » leaves a dangling « · » and breaks the line |
| 9 | Error Recovery | 3 | Greyed « Mise en production » explains itself only after a click |
| 10 | Help and Documentation | n/a | On-screen text rule forbids help text |
| **Total** | | **27/36** | Good |

## Design Specificity Verdict
Grounded in the product: the status line speaks the factory's own vocabulary (suite, traversée, site en ligne), no decorative cards or icons. Header 230 → 94 px on desktop, 196 → 114 px on a 390 px phone with « Mise en production ».

**Deterministic scan**: 5 findings in panel/index.html + style.css (broken-image on the JS-filled lightbox img: false positive; overused-font Geist, pulsing typing dots, stale-gauge stripes: pre-existing, outside the header). None in `.project-head`, `#more`, `.head-meta`. In-page overlay impossible: the panel's CSP blocks injected scripts and WebAssembly.

## Priority Issues
- [P1] On a phone, « Mise en production » and « Plus » dropped under the name (header 162 px at 390 px).
- [P1] Opening « Détail » left a dangling « · » after it.
- [P2] Mixed link styles on one line (#site bold ink vs. muted neighbours).
- [P2] Greyed « Mise en production » takes row 1 when nothing waits.
- [P3] No sign that « Plus » opens a menu.

## Persona Red Flags
- Owner on a phone: two button rows pushed the tabs down.
- « Détail » summary 38 px wide under the finger.

## Minor Observations
- Phone « Plus » menu: links smaller than the buttons below them.
- Separators end a wrapped line (« Lancer · ») by design, never start one.
- Menu shadow lighter than dialogs (the design system's --shadow is none).
