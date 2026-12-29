---
target: "panel, every screen (Amélioration UI #985)"
total_score: 31
max_score: 36
first_score: 28
na_heuristics: 10
p0_count: 0
p1_count: 1
target_path: /home/user/factory/panel/index.html
timestamp: 2026-12-29T09-10-00Z
slug: panel-index-html
---
Method: dual-agent (A: design review on screenshots + source · B: detector CLI + axe-core, contrast, overflow, touch targets, focus and field borders at 320/390/768/1024/1440 px, light and dark), isolated sub-agents; one re-check after the fixes.
Screens: every screen of e2e/phone-widths.e2e.mjs, plus: busy, empty, failed, loading and alert boards, no project, production and gap windows, Stack technique (filled and empty), Agent (empty, answered, refused, read token), advanced settings, empty pile, empty and measured Consommation.

## First critique: 28/36 (help n/a: screen-text rule)

| # | Heuristic | First |
|---|---|---|
| 1 | Visibility of status | 4 |
| 2 | Match with real world | 3 |
| 3 | User control | 3 |
| 4 | Consistency | 2 |
| 5 | Error prevention | 3 |
| 6 | Recognition | 3 |
| 7 | Flexibility | 4 |
| 8 | Aesthetic & minimalist | 3 |
| 9 | Error recovery | 3 |
| 10 | Help | n/a |

## Issues and what was done
- [P1] Top bar from 601 to about 1150 px with « Déclarer stable » shown: « Se déconnecter » cut and out of reach. → the last buttons wrap.
- [P2] « En ligne :1modification d'écart », « 1agent lancé »: spaces eaten by an inline-flex link. → inline-block.
- [P2] Field borders at 1.2:1. → one `--field` border for every field and list (3:1 or more).
- [P2] « Enregistrer » of Paramètres looked active while disabled. → 55 % like Réglages généraux.
- [P2] Phone: the deploy-runner notice pushed the cards off the screen. → its command on one line, copied whole by its button.
- [P2] Phone: orange dot on the project arrow barely visible. → its ink ring is back.
- [P2] « Détail » jumped away when opened. → a button that stays, its list on its own row.
- [P3] Underlined « · » after « Détail »; « 8 / semaines »; « Non / envoyé »; « Ajouter l'adresse du site en ligne » smaller and bolder than its neighbours; empty-chat title touching the header; « serveur de dev presque plein » without a capital on its card; 32 px instead of 48 px under « À vous de jouer » on a phone; 19 px links in « Pas encore en ligne »; « Mise en production » losing part of its touch area. → all fixed.

## Detector (B)
15 findings: 14 known false positives or accepted (Geist, lightbox, typing dots, hatching, blockquote bar, issue numbers in comments, 12 and 15 px in the top bar); `.head-meta` at 14 px is the size written in DESIGN.md (#924). axe: 0 violation. No text under 12 px, no sideways scroll, no missing focus style.

## Kept
- QR window sentence: fixed word for word by the validated spec #736.

- « à 9:26 » in the wake-up banner: the panel's shared time format (`atText`), used by other messages.

## Re-check: 31/36 (no P0 or P1; consistency 3, error prevention, recognition and recovery 4)
One P2 and four P3 found, all fixed without a new critique: the empty conversation opens on its title; « Nouvelle conversation » stays whole above « Non envoyé »; the orange dot no longer covers the arrow; the first column of « Qualité » is flush; « Débloquer » loses its blue border on a red card.

Questions skipped: run autonome de la factory
