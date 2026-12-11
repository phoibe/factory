---
target: "Réglages généraux et Consommation (#630)"
total_score: 27
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
target_identity: "file:/home/user/factory/panel/index.html"
target_fingerprint: "sha256:b199d7c8dce3c5129f05f7345298467f744512edcb9c0672c99676fa8b7c662d"
target_path: /home/user/factory/panel/index.html
timestamp: 2026-11-28T15-05-18Z
slug: panel-index-html
---
Method: dual-agent (A: design review · B: detector + browser evidence)

Contexte : demande #630 (effort par type de tâche et « Mode économe » dans les Réglages généraux, filtre « Mode économe » sur « Consommation »).

## Design specificity verdict

**Specific and quiet.** The new controls reuse the panel's own blocks (framed fieldset row, bold-label checkbox like « Paramètres », bold-label select like the « Consommation » filters), with no new colour and no blue: One Voice Rule holds, dark mode correct. Weaknesses are text and density, not visual language.

Deterministic scan: 7 warnings, all pre-existing (overused-font Geist ×3, pulsing-dot ×2 chat typing dots, side-tab style.css:304, broken-image index.html). Overlay injected on both screens at 1280/390 px light/dark: only pre-existing `line-length` on `.models-note` and overused-font. Measurements: new selects 44 px tall, contrast ≥ 6.05 (AA), no horizontal overflow at 390 px.

## Nielsen heuristics

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 3 | Save bar states clear; unreadable settings disable controls |
| 2 | Match system / real world | 2 | Economy help uses insider words (« relectures 2 et 3 ») |
| 3 | User control and freedom | 3 | Nothing written before « Enregistrer » |
| 4 | Consistency and standards | 3 | Grey « Effort » label differs from bold labels |
| 5 | Error prevention | 2 | Revue « Élevé » silently capped on small requests |
| 6 | Recognition rather than recall | 3 | Effort next to its engine, defaults = today |
| 7 | Flexibility and efficiency | 3 | Native selects, one save |
| 8 | Aesthetic and minimalist design | 2 | « Modèles » block much denser, long on phone |
| 9 | Error recovery | 3 | Unreadable state clear |
| 10 | Help and documentation | 3 | Too much text rather than too little |
| **Total** | | **27/40** | **Acceptable** |

## Priority issues

- **[P1] « Mode économe » help text explains how the system works** (breaks « Textes à l'écran »). Fix: remove the paragraph and its aria-describedby; DESIGN.md line updated. → /impeccable clarify
- **[P2] Phone: « Consommation » filters wrap raggedly with the third list** (Période alone, Taille + Mode économe together). Fix: stack the three lists under ~600 px; DESIGN.md « les trois listes l'une sous l'autre ». → /impeccable adapt
- **[P2] « Modèles » block density on phone**: effort list drops under the engine list on each row. Fix: keep both side by side when they fit. → /impeccable layout
- **[P3] Desktop: grey « Effort » label floats above the second list only**, leaving an empty band above the engine list. Fix: align both lists. → /impeccable layout
- Rejected: recording the mode only on small requests. The mode also lightens review rounds 2–3 of every size, so the spec's per-request trace stands.

## Persona red flags

- **Pierre (phone first, non-technical)**: has to parse « relectures 2 et 3 »; long settings page on phone.
- **Casey (distracted mobile)**: ragged filter rows make « Mode économe » look like a sub-option of « Taille ».
- **Sam (screen reader)**: names good; checkbox reads a 30-word description (goes away with P1).

## Minor observations

- « Tous » vs « Toutes les demandes » default wording.
- Pre-existing (out of scope): `.models-note` paragraph and some role help texts explain internals; `.models-note` and `.usage-note` exceed 65 characters per line on desktop.

## Questions to consider

- Should the Revue effort list itself show the economy cap rather than a sentence?
