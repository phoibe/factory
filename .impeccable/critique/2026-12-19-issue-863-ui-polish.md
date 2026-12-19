---
target: "panel, every screen (Amélioration UI #863)"
total_score: 27
max_score: 36
first_score: 26
na_heuristics: 10
p0_count: 0
p1_count: 2
target_path: /home/user/factory/panel/index.html
timestamp: 2026-12-19T10-40-00Z
slug: panel-index-html
---
Method: dual-agent (A: design review on screenshots + source · B: detector CLI + axe-core, contrast, overflow, touch targets and font sizes over every SCREENS entry of e2e/phone-widths.e2e.mjs, light/dark, 320/390/1440 px), isolated sub-agents; one light re-check after the fixes (P1 found).
Screens: Connexion (computer and phone), Suivi (blocked, stuck, overrun cards), Suivi of a project with an ordinary name, project list, Plus menu, « Sur mon téléphone », Agent, « Refaites votre jeton » card, Paramètres, Réglages généraux, Pile des contrôles (late holder), Consommation.

## Scores
First critique 26/36 (help n/a: screen-text rule), down from 28 on 11 Dec. Re-check 27/36 (no P0 or P1 left; H8 up, H7 down to 2: no shortcuts or bulk actions, a choice).

| # | Heuristic | First |
|---|---|---|
| 1 | Visibility of status | 3 |
| 2 | Match with real world | 3 |
| 3 | User control | 3 |
| 4 | Consistency | 3 |
| 5 | Error prevention | 3 |
| 6 | Recognition | 3 |
| 7 | Flexibility | 3 |
| 8 | Aesthetic & minimalist | 2 |
| 9 | Error recovery | 3 |
| 10 | Help | n/a |

## Priority issues and what was done
- [P1] « Traversée moyenne : 12 h 34 · objectif < 30 min »: wide gaps around every figure and « min » alone on its line at 390 px (each text node was a flex item of .suite-line). → #traversal-line is one text run (display: block).
- [P1] Réglages généraux, wake warning: four red lines explaining consequences (screen-text rule). → one sentence, « Réveil régulier absent : la clé de réveil n'est pas créée, ou ne marche plus. », then its link.
- [P2] Pile des contrôles, phone: the green dot alone on its line, « depuis » misaligned. → the text block stays beside the dot (flex 1 1 0).
- [P2] Pile des contrôles, late holder: orange banner with a green « ok » dot. → the dot follows the banner (warn); the late variant is now in DESIGN.md.
- [P3] Dev-server notice: « : ses tâches » started a line on phones. → non-breaking space before « : ».
- [P3] Phone login: « (tous les / dépôts) » broke inside the parenthesis, « créez-le ici » sat under the button it names. → sentence above the button, no break inside the parenthesis, « 90 jours » kept together.
- [P3] Plus menu: links, buttons and « Se déconnecter » ran together (the logout's top border was hidden by its own border). → a full-width rule between each group; written in DESIGN.md « Projet → Sur téléphone ».

## Detector and measurements (B)
- CLI: 12 findings; known false positives (Geist ×3, lightbox src, typing dots ×2, blockquote bar, « #740 » in a CSS comment), new false positive (« #813 » in a CSS comment read as a colour), stale-gauge hatching (meaningful), header gauges at 12 px (accepted, #651), desktop header buttons at 15 px (kept: one row with six buttons, #834).
- axe: 0 violations on every screen, width and theme. Contrast: 0 failures. Overflow at 320/390/1440: none. Text under 12 px: none.
- Touch targets: every flagged element has a hit area of 44 px or more through its label or a ::after extension.

## Points restants
- [P2] Agent tab with the « Refaites votre jeton » card on a 900 px high screen: the conversation is short, the first example is cut by the composer (it scrolls).
- [P3] Sentences fixed word for word by validated specs, kept: the QR window sentence (#736), the « Refaites votre jeton » sentence (#737).
- [P3] Empty board headline at the project title's size; Consommation « 100 000 tokens » vs « 1,1 M de tokens »; « Jour » and « Heure » lists of different widths.

Questions skipped: run autonome de la factory

## Re-check notes (kept, by design)
- Phone header without « Privé · 2 en parallèle »: DESIGN.md « Téléphone » shows only the project name and its status lines.
- Pile des contrôles subtitle and drag line: sentences the owner wanted in the validated mock-up (DESIGN.md « Pile des contrôles »).
- Blocked card « Bloqué » then « Lisez la carte »: wording from the review of 11 Dec.
- Compact header gauges write « 12h27 » without spaces to keep one row on phones.
