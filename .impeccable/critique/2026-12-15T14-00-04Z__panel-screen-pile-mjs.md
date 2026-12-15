---
target: Pile des contrôles
total_score: 31
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 0
target_identity: "file:/home/user/factory/panel/screen-pile.mjs"
target_fingerprint: "sha256:f7171d0b1c3b050f4f21351adfa6efe23d234ad0b3ae8d93544cd7141cbef35e"
target_path: /home/user/factory/panel/screen-pile.mjs
timestamp: 2026-12-15T14-00-04Z
slug: panel-screen-pile-mjs
---
# Critique — Pile des contrôles (second pass, after the fixes)

Method: one isolated design-review sub-agent (second pass only re-runs Assessment A).

| # | Heuristic | Score |
|---|---|---|
| 1 | Visibility of system status | 3 |
| 2 | Match with the real world | 3 |
| 3 | User control and freedom | 3 |
| 4 | Consistency and standards | 3 |
| 5 | Error prevention | 3 |
| 6 | Recognition rather than recall | 4 |
| 7 | Flexibility and efficiency | 3 |
| 8 | Aesthetic and minimalist design | 3 |
| 9 | Error recovery | 3 |
| 10 | Help and documentation | 3 |
| | **Total** | **31/40** |

No P0 or P1 remains.

## Remaining issues
- [P2] « #n » repeated in the « En cours » banner when the title is « Demande #n » — fixed after this pass.
- [P2] Focus lost after « Passer en tête » with mouse or tap — fixed after this pass (focus on the moved row's handle).
- [P3] Plain space before « : » in the read-error line — fixed after this pass.
- [P3] The « contrôles » chip on almost every row (validated wording, left).
- [P3] Dragging on phone does not scroll the page near the edges (« Passer en tête » covers it; left).
