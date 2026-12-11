---
target: onglet Agent (issue 642)
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/home/user/factory/panel/screen-chat.mjs"
target_fingerprint: "sha256:25ce1fbd46d9a03eeec22a5fdee4f5ae9ffceb9325111368610ead1b9351f199"
target_path: /home/user/factory/panel/screen-chat.mjs
timestamp: 2026-11-28T20-13-10Z
slug: panel-screen-chat-mjs
---
# Critique: onglet « Agent » — discussion en direct et secours (issue #642)

Two isolated assessments (A: design review, B: detector + browser evidence), Chromium at 390x844 and 1280x800, light/dark, reduced motion.

## Design specificity
Mostly specific: the single waiting line (real first-person steps, mono timer, honest usual delay) belongs to this product. The fallback and read-only states are generic (dashed gray `.notice` pill with inline button) and expose the live/slow split.

## Heuristics (A)
| # | Heuristic | Score |
|---|---|---|
| 1 | Visibility of system status | 3 |
| 2 | Match with real world | 3 |
| 3 | User control and freedom | 2 |
| 4 | Consistency and standards | 2 |
| 5 | Error prevention | 3 |
| 6 | Recognition rather than recall | 2 |
| 7 | Flexibility and efficiency | 2 |
| 8 | Aesthetic and minimalist design | 3 |
| 9 | Error recovery | 3 |
| 10 | Help and documentation | 3 |
| | **Total** | **26/40** |

## Priority issues
- **[P1] Composer hidden, no way forward while a fallback answer is awaited** (`drawComposer`, `readOnly()`): empty lower half, no input, no invite. Fix: never leave the composer slot empty; render a full-width secondary « Nouvelle conversation » in the `#chat-form` slot from the moment of the fallback (and for every read-only slow conversation).
- **[P1] Mid-conversation fallback looks like lost history**: the new slow thread shows only the last message under the same title. Fix: show the earlier exchange (read-only) above the fallback message.
- **[P2] Read-only invite in the scrolling thread**, wraps mid-sentence on desktop, off-screen in long threads, dashed border reads as placeholder. Fix: move to the composer slot; solid `.notice` border; flex column.
- **[P2] Focus lost on `<body>`** when opening a read-only conversation or after a fallback (composer hidden). Fix: focus the invite button.
- **[P2] « Textes à l'écran »**: `CONTINUE_SAID` explains the mechanism (« …elle vous répondra en quelques secondes »). Fix: « Pour continuer, démarrez une nouvelle conversation. »
- **[P2] Contradicting statuses**: « envoi… » under the owner's bubble during the whole live wait; list says « Aucune conversation pour l'instant. » while the first live conversation streams; a just-fallen-back conversation shows no « L'agent réfléchit » in the list.

## Persona red flags
- Owner on phone: after a fallback cannot type, no reason given; two rows with the same title.
- Screen reader: typing dots keep `aria-label="L'agent réfléchit"` while the line says the real step.

## Minor observations
- Waiting line wraps inside « d'habitude, quelques secondes » at 390 px (`.usual` should not break).
- « Terminer » offered while the fallback answer is still awaited.
- Fallback notice centred while the waiting line is left-aligned.
- Kept on purpose (validated spec wording): the fallback sentence and the slow-path steps (third person) are the exact texts of the spec's acceptance criteria.
- Detector: overused-font (Geist, set by DESIGN.md), pulsing dots (real wait indicators, stopped under reduced motion), side-tab on blockquote and broken-image on the lightbox are false positives / out of scope.

Questions skipped: run autonome de la factory
