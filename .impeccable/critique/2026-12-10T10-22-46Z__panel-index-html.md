---
target: carte Refaites votre jeton (onglet Agent)
total_score: 28
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/home/user/factory/panel/index.html"
target_fingerprint: "sha256:6942381c868641e01fd24f1f986ec95af415e72b538f7c6ef31200a7cbe8b2ab"
target_path: /home/user/factory/panel/index.html
timestamp: 2026-12-10T10-22-46Z
slug: panel-index-html
---
Method: dual-agent (A: design review · B: detector + browser)

# Critique — carte « Refaites votre jeton » (onglet Agent, #737)

## Design Health Score
| # | Heuristic | Score | Key Issue |
|---|---|---|---|
| 1 | Visibility of System Status | 3 | « Vérification… » looks enabled; chat note blames the live server |
| 2 | Match System / Real World | 2 | « adresse… devenue secrète », « chemin lent » (wording fixed by the owner's spec) |
| 3 | User Control and Freedom | 3 | card cannot be set aside; squeezes the chat on a computer |
| 4 | Consistency and Standards | 3 | « une minute ou plus » vs « environ 1 à 2 min » |
| 5 | Error Prevention | 3 | field editable during the check |
| 6 | Recognition Rather Than Recall | 3 | |
| 7 | Flexibility and Efficiency | 3 | |
| 8 | Aesthetic and Minimalist Design | 2 | two-sentence text block; ~300 px card on computer |
| 9 | Error Recovery | 3 | refusal moves the button on phones |
| 10 | Help and Documentation | 3 | prefilled GitHub link is the help |
| **Total** | | **28/40** | Good |

## Design Specificity Verdict
Mostly specific: panel vocabulary (surface card, ↗ secondary link, one blue action, failure-red refusal); flow built for this product (same-account check, no sign-out, other tabs adopt the token). Generic: the text block; on a computer the card breaks the Agent layout (frame « toute la hauteur restante »).

Detector: 5 page-level findings, none on the card (broken-image #lightbox-img false positive; overused-font panel-wide; pulsing-dot ×2 and repeating stripes pre-existing). Browser overlay: straggler « plus). » alone on the card paragraph's last line (390/320 px). No sideways scroll 320–1280, contrasts AA in both themes, focus order logical, refusal under the field.

## Priority Issues
1. [P1] Computer: card squeezes the conversation frame to 240 px, message field below the fold at 1280×800 → compact one-row card ≥ 700 px.
2. [P1] Text: two sentences, 72ch, straggler → one sentence (spec wording), 65ch, text-wrap pretty.
3. [P2] Chat note gives the server as the reason while the card is up → spec keeps « la ligne habituelle »: left as is, listed in the PR.
4. [P2] Phone: focus lost after saving on touch → focus the saved line.
5. [P3] « Vérification… » looks enabled → disabled style, field read-only during the check.

## Persona Red Flags
Jordan (non-technical owner): the body's technical words; Casey (phone): card hidden once a conversation is open, the note says « ne répond pas »; Sam (AT): focus lost on touch after saving.

## Minor Observations
Error `text-wrap: balance` makes verse-like lines; saved line stays the whole session; empty submit shows the browser bubble.

Questions skipped: run autonome de la factory
