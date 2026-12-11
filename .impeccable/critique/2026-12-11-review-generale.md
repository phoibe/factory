---
target: "panel, every screen (general review #813)"
total_score: 28
max_score: 36
first_score: 26
na_heuristics: 10
p0_count: 0
p1_count: 1
target_path: /home/user/factory/panel/index.html
timestamp: 2026-12-11T20-00-00Z
slug: panel-index-html
---
Method: dual-agent (A: design review on screenshots + source · B: detector CLI + rendered-page measurements over every SCREENS entry of e2e/phone-widths.e2e.mjs, light/dark, 1440/390/320 px), isolated sub-agents; one light re-check after the fixes (P1 found).
Screens: Connexion (computer and phone), Suivi (busy board, blocked, stuck, overrun), Suivi of a project with an ordinary name, project list (phone), Plus menu (phone), « Sur mon téléphone », Agent, « Refaites votre jeton » card, Paramètres, Réglages généraux, Consommation.

## Scores
First critique 26/36 (help n/a: screen-text rule), down from 28 on 24 Nov. Re-check 28/36.

## Priority issues and what was done
- [P1] Forgotten-project notice above the project title: heavy orange card on every tab. → compacted (8×12 px padding, one weight 500), kept its owner-validated sentence (#504); documented in DESIGN.md « Projet ».
- [P2] Agent tab with the token card: conversation 90 px tall. → chat frame at least 360 px.
- [P2] Contract block explaining sentence (screen-text rule). → removed; block added to the « Page de réglages » layout.
- [P2] Wake-up warning in bold red over four lines. → regular weight (its sentence is fixed by spec #754).
- [P2] Blocked card: « Bloqué », « Débloquez l'agent », « Débloquer ». → the middle line is now « Lisez la carte ».
- [P3] « min » of « objectif < 30 min » alone on its line at 390 px. → non-breaking space, the line no longer breaks anywhere.
- [P3] Phone « Plus » menu ghost buttons looked disabled. → ink text in the menu.

## Detector and measurements (B)
- CLI: 10 distinct findings; known false positives (Geist ×4, lightbox src, typing dots ×2, blockquote bar), new false positive (« #740 » in a CSS comment read as a colour), advisory stripes of a stale gauge (meaningful, kept), real: header gauges at 12 px (kept: the header's compact gauges, #651).
- axe: 0 violations once settled (transient contrast during the board's first fade). Contrast: 0 failures. Overflow at 320/390 px: none.
- Touch targets: checkboxes and radios of Paramètres and Réglages généraux still 18 px (known since 24 Nov, label not wrapping the input).
- Fixed since 24 Nov: #stack-body focusable region, .pwarn 12 px, .num 14.72 px, #chat-back 17.6 px, summary 1 px ring.

## Points restants
- [P3] Phone project list: « Fermer » top right while the « Fenêtre » layout puts buttons bottom right.
- [P3] Agent tab with the token card at 1440 px: the empty state's title sits against the conversation header.
- [P3] The forgotten-project notice names another project above the current one (behaviour of #504, unchanged).
- Minor: « Review générale » / « Amélioration UI » labels; 18 px checkboxes.

Questions skipped: run autonome de la factory
