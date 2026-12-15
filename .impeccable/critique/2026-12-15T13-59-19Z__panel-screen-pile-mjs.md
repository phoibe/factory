---
target: Pile des contrôles
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
target_identity: "file:/home/user/factory/panel/screen-pile.mjs"
target_fingerprint: "sha256:378e5902a4eb8a86a3c75c3447add2aaa82a163bb046d6596986a634bc196e2a"
target_path: /home/user/factory/panel/screen-pile.mjs
timestamp: 2026-12-15T13-59-19Z
slug: panel-screen-pile-mjs
---
# Critique — Pile des contrôles (first pass)

Method: two isolated sub-agents (A design review, B detector + browser evidence).

**Design specificity**: product-specific — the green « En cours » banner over a numbered, reorderable list makes the one-at-a-time dev server visible; same language as the other pages apart.

| # | Heuristic | Score |
|---|---|---|
| 1 | Visibility of system status | 2 |
| 2 | Match with the real world | 3 |
| 3 | User control and freedom | 2 |
| 4 | Consistency and standards | 2 |
| 5 | Error prevention | 2 |
| 6 | Recognition rather than recall | 3 |
| 7 | Flexibility and efficiency | 3 |
| 8 | Aesthetic and minimalist design | 3 |
| 9 | Error recovery | 3 |
| 10 | Help and documentation | 3 |
| | **Total** | **26/40** |

**Deterministic scan**: no finding in screen-pile.mjs; three off-scale values in `.pile-*` CSS (focus radius 8px, grip 1.25rem, chip .75rem); one widowed line in the help text at 375 px; axe-core 0 violations; contrast ≥ 5.4:1 everywhere; 44 px targets; no sideways scroll from 320 to 390 px.

## Priority issues
- [P1] « Contrôles » top button not pressed while the page is open.
- [P2] No visible confirmation after a move.
- [P2] « Passer en tête » on every phone row (kept: the spec asks for it) and 6 px off the title.
- [P2] Keyboard hint visible to touch users in the footnote.
- [P3] Kind chip repeats the title of the full suite.

## Minor
- « #n » repeated when the title is « Demande #n »; plain spaces before « : »; dark-mode drag shadow invisible.
