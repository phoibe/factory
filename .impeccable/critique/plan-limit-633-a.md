---
target: "Tableau (onglet Suivi) : cartes mises de côté par la limite du forfait (#633)"
branch: claude/issue-633-limite-forfait
diff: 3f34ea5..HEAD -- panel/ e2e/plan-limit.e2e.mjs
total_score: 28
max_score: 40
na_heuristics: ""
p0_count: 0
p1_count: 2
evaluator: A (independent)
---

Method: assessment A, one of two independent evaluations (no sub-agents, at the caller's request). Detector run in the same context, after the visual review.

Rendered with `e2e/fixture.mjs` (`withPanel` + `issue`), Chromium /opt/pw-browsers/chromium, deviceScaleFactor 1, 1280×900 and 390×844, light and dark. Board: #3 first set-aside card (lane « À vous de jouer »), #5 another card hit by the same limit (« En file d'attente »), #7 spec waiting for « go », #4 launch failure « Relance prévue à … », #8 agent at work, #9 queued. Three variants: hour known today (« à 18:00 »), far hour (« lundi à 9:00 »), unknown hour (« attend votre réponse »).
Screenshots: /tmp/claude-0/-home-user-factory/552c8b9a-1d49-55dc-b9fe-1b52517edd11/scratchpad/critA/{time,monday,unknown}-{desktop,phone}-{light,dark}.png, and the tested fix: fix-probe.png.

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 2 | The one useful fact, the hour, breaks in two (« 18:0 / 0 », « 9:0 / 0 ») on every desktop card and on the phone with « lundi » |
| 2 | Match System / Real World | 3 | « Limite du forfait atteinte » is plain French; but « attend votre réponse » on a card that waits for nothing |
| 3 | User Control and Freedom | 3 | The first card keeps its button to open the thread (answer, change model); the others need nothing |
| 4 | Consistency and Standards | 2 | Second card: queued, not red, yet says « attend votre réponse »; first card: « Bloqué » + « Débloquer » next to « reprise prévue à 18:00 » |
| 5 | Error Prevention | 3 | Only one red card and one ring; the others don't redden the project dot |
| 6 | Recognition Rather Than Recall | 3 | The mention repeats the hour on every card hit; the card it waits on is not named |
| 7 | Flexibility and Efficiency | 3 | Nothing to do in the normal case; you can answer to go faster |
| 8 | Aesthetic and Minimalist Design | 3 | Same grey line as « Relance prévue », no new colour or font, no estimate; spoiled by the broken hour |
| 9 | Error Recovery | 3 | The card's thread says what to do; the board line says when it starts again |
| 10 | Help and Documentation | 3 | No explanatory text on the screen (rule followed); the detail is one click away in the message |
| **Total** | | **28/40** | **Good, with two defects to fix** |

## Design Specificity Verdict

**LLM assessment**: the change uses the panel's own vocabulary well. The set-aside card reads like the sibling « Relance prévue à … » (grey dot, muted 13 px text, estimate removed), the first card takes the red « Bloqué » treatment that already exists, and the other cards stay on surface 2 in the queue without red. No new colour, font or component: compliant with DESIGN.md and with « Le plan d'architecte ». **Textes à l'écran** check: the only new text is a status line (« Limite du forfait atteinte · reprise prévue à 18:00 / lundi à 9:00 / attend votre réponse »). It is a label, not an explanation, so it is allowed. No sentence explaining how the screen works was added.

**Deterministic scan** (`impeccable detect --json panel/index.html panel/screen-board.mjs`): 4 warnings, none from this change. `overused-font` (Geist) is a false positive: DESIGN.md requires Geist. `pulsing-dot` ×2 is the « Réfléchit… » animation of the Agent tab, not the board. `broken-image` is an `<img>` in index.html whose src is set at runtime, also a false positive. The detector does not see the broken hour (a layout problem at render time), so it was found only by looking at the screenshots.

**Visual overlays**: not injected. The panel's CSP (`style-src 'self'`) refuses inline styles and scripts; screenshots used instead.

## Overall Impression

The right idea, carried out with restraint: one red card, the others grey, the hour shown where you look. But on every desktop card the hour, the only number that matters here, breaks across two lines and reads « 18:0 » / « 0 ». And with an unknown hour, the card that « asks nothing of you » says it is waiting for your answer.

## What's Working

- **The rule of one red card is kept**: only #3 (the card that rang) is red with « Bloqué »; #5 stays in « En file d'attente » on surface 2, without red, and doesn't redden the project dot. Calm, in line with « Bleu signal / rouge = attend une réponse ».
- **Same family as the launch failure**: `.doing.plan-limit` reuses `.doing.relaunch` (muted, 400), so a pause reads as « waiting », not as « an agent at work ». Removing the « Ensuite ~… de travail des agents » estimate avoids a false promise.
- **Light and dark**: grey text on red-soft background meets AA (≈5.3:1 light, ≈5.7:1 dark); equal card heights in « À vous de jouer » are kept (red card and blue card aligned at the bottom).

## Priority Issues

**[P1] The hour breaks in two: « 18:0 » / « 0 »**
- *Why*: `.doing` is `display: inline-flex; gap: 8px`. `monoNumbers` wraps « 18:00 » in a `span.num`, which becomes its own flex item next to the text node. When the line is too long for the card (every desktop card at 280–340 px; on the phone as soon as « lundi » is added), the `.num` item shrinks and breaks inside the hour. Seen in desktop light/dark (#3 and #5) and phone light/dark in the « lundi à 9:00 » variant. Side effect of the same gap: double space before the hour (« prévue à  18:00 », and already « Relance prévue à  15:22 »).
- *Fix* (tested in the browser, fix-probe.png: « … reprise prévue lundi / à 9:00 » wraps cleanly): in `screen-board.mjs` put the text in a single span, `el('p', { class: 'doing plan-limit' }, el('span', { class: 'dot', 'aria-hidden': 'true' }), el('span', {}, planLimit))`; in `style.css`, `.doing.plan-limit { display: flex; align-items: baseline; }` and `.doing .num { white-space: nowrap; }`. Do the same for `.doing.relaunch` (same structure). Add an e2e check that the bounding box of `.plan-limit .num` has a single line height at 1280 px.
- *Command*: /impeccable layout

**[P1] « attend votre réponse » on a card that waits for nothing**
- *Why*: with an unknown hour, `planLimitLine` gives the same text for every card. Card #5 (« Rien à faire de votre côté » per the spec, not red, in the queue) says « Limite du forfait atteinte · attend votre réponse ». Pierre then looks for what to answer on #5, and its message tells him the opposite. This breaks the rule « red / at the top = waiting for you » that the change otherwise respects.
- *Fix*: in `planLimitLine`, when `limit.first === false` and `until == null`, write « Limite du forfait atteinte · reprend avec la demande #3 » (number in mono, from `limit.place.number`; another project: « … avec une demande de <projet> »), or just « Limite du forfait atteinte ». Keep « attend votre réponse » for the first card. Add an e2e test for the « other card, unknown hour » case.
- *Command*: /impeccable clarify

**[P2] First card: « Bloqué » + « Débloquer » next to « reprise prévue à 18:00 »**
- *Why*: three signals, two of them contradictory. The red tag and the button say « you have to act », the line says « it starts again on its own at 18:00 ». On the phone, Pierre may unblock out of reflex. The spec's choice to put the card among the blocked ones (it rang) is kept; only the button's wording conflicts.
- *Fix*: when the hour is known, give the reply button the neutral word already used elsewhere, « Voir… » (DESIGN.md: « un mot chacun, « Voir… » »), in place of « Débloquer », via `REPLY_LABELS` when `planLimit`; keep « Débloquer » when the hour is unknown (« attend votre réponse »). The « Bloqué » tag and the red stay.
- *Command*: /impeccable clarify

**[P3] Two-line mention and dot centred on the block**
- *Why*: « Limite du forfait atteinte · reprise prévue à 18:00 » (52 characters) takes two lines in a desktop card, with the dot centred between them (`align-items: center`), whereas « Relance prévue à 15:22 » fits on one.
- *Fix*: the `align-items: baseline` from P1 puts the dot on the first line. The wording is the validated spec's: don't shorten it without the owner's approval (possible « Limite du forfait · reprise à 18:00 »).
- *Command*: /impeccable polish

## Persona Red Flags

**Pierre on his phone (« go » in a few seconds)**: the red card with « Débloquer » at the top of « À vous de jouer » pulls the thumb, even though nothing needs doing before 18:00 (P2). In the « lundi » variant, « 9:0 / 0 » cannot be read (P1).

**Sam (accessibility)**: the dot is `aria-hidden`, the line is real text: fine. On a screen reader, « Débloquer » next to « reprise prévue » conflicts the same way (P2). Contrast is AA in both themes.

**Alex (desktop follow-up)**: two set-aside cards that don't name each other. On #5, it would help to know which card it is waiting on (P1, the fix with the number).

## Minor Observations

- « reprise imminente » (hour passed, card not yet restarted) was not rendered. The wording is fine; check that the card switches to it without a reload (the board's re-render passes `now`).
- Detector: no new finding. Its findings are false positives here (Geist set by DESIGN.md) or outside the board.

## Questions to Consider

- Is the red justified once the factory has given an hour and will restart on its own? (The spec says yes, because the phone rings; the « Voir… » button reduces the conflict without changing that.)
- Should the line name the card everything is waiting on (« avec la demande #3 »), so that Pierre opens the right message?

Questions skipped: run autonome de la factory.
